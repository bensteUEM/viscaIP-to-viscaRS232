const { SerialPort } = require('serialport')
const udp = require('dgram')
const fs = require('fs')
const path = require('path')
const { createViscaIpMessage, createViscaIpResponse, parseViscaIpMessage } = require('./visca-ip')
const { SerialResponseRouter, responseCameraAddress } = require('./serial-response-router')
const { SerialCommandQueue } = require('./serial-command-queue')
const { CameraStateCache, createCameraRefreshInquiries } = require('./camera-state')
const { SerialFrameParser } = require('./serial-frame-parser')
const { closeFile, configureFile, log } = require('./logger')
const { Metrics } = require('./metrics')

const config = {
	port_udp: 52381,
	port_udp_count: 2,
	port_serial: '/dev/ttyUSB0',
	baudRate: 9600,
	log_file: undefined,
	customViscaId: undefined,
}

const cameraStateCache = new CameraStateCache()
const metrics = new Metrics()

let serialPort
let refreshGeneration = 0
const udpSockets = []
let summaryTimer = null
let shuttingDown = false
const responseRouter = new SerialResponseRouter(
	(context, response) => {
		if (context.internalRefresh) {
			// A late refresh from the previous selection must not repopulate the current cache.
			if (context.generation !== refreshGeneration) {
				log('debug', 'camera.refresh.stale', {
					camera: context.cameraId,
					generation: context.generation,
				})
				return
			}
			if (response[1] === 0x50 && response.length > 3) {
				cameraStateCache.set(context.inquiry, response)
			} else {
				log('warn', 'camera.status.failed', {
					camera: context.cameraId,
					generation: context.generation,
					inquiry: context.inquiry.toString('hex'),
					response: response.toString('hex'),
				})
			}
			return
		}
		sendViscaResponse(context.client, context.sequence, translateViscaIdForIp(response))
	},
	(message) => {
		metrics.increment('router.unmatched')
		log('warn', 'serial.response.unmatched', { reason: message })
	},
	(context) => serialQueue.complete(context.queueToken)
)
const serialQueue = new SerialCommandQueue({
	onSend(job) {
		for (const context of job.contexts) {
			context.queueToken = job.token
			if (job.type === 'inquiry') {
				responseRouter.addInquiry(job.payload, context)
			} else {
				responseRouter.addCommand(job.payload, context)
			}
		}
		writeSerial(job.payload, job.token)
	},
	onDrop(context, errorCode) {
		if (context.internalRefresh) {
			return
		}
		sendViscaResponse(context.client, context.sequence, Buffer.from([0x90, 0x60, errorCode, 0xff]))
	},
	onJoin(job, context) {
		context.queueToken = job.token
		responseRouter.addInquiry(job.payload, context)
	},
	onTimeout(job) {
		const refreshContext = job.contexts.find((context) => context.internalRefresh)
		log('error', 'serial.transaction.timeout', {
			transaction: job.token,
			bytes: job.payload.toString('hex'),
			camera: refreshContext?.cameraId,
			generation: refreshContext?.generation,
		})
	},
})

function loadFile() {
	try {
		const rawdata = fs.readFileSync(path.join(__dirname, '..', 'config.json'))
		const fileConfig = JSON.parse(rawdata)

		for (const key of ['port_udp', 'port_udp_count', 'port_serial', 'baudRate', 'log_file']) {
			if (fileConfig[key] !== undefined) {
				config[key] = fileConfig[key]
			}
		}
	} catch (error) {
		log('error', 'config.load.failed', { error: error.message })
	}
}

function validateConfig(settings) {
	const errors = []
	if (!Number.isInteger(settings.port_udp) || settings.port_udp < 1 || settings.port_udp > 65535) {
		errors.push('port_udp must be an integer from 1 to 65535')
	}
	if (!Number.isInteger(settings.port_udp_count) || settings.port_udp_count < 1 || settings.port_udp_count > 16) {
		errors.push('port_udp_count must be an integer from 1 to 16')
	}
	if (settings.port_udp_count && settings.port_udp && settings.port_udp + settings.port_udp_count - 1 > 65535) {
		errors.push('configured UDP port range exceeds 65535')
	}
	if (typeof settings.port_serial !== 'string' || settings.port_serial.trim().length === 0) {
		errors.push('port_serial must be a non-empty string')
	}
	if (!Number.isInteger(settings.baudRate) || settings.baudRate < 1200 || settings.baudRate > 4000000) {
		errors.push('baudRate must be an integer from 1200 to 4000000')
	}
	if (settings.log_file !== undefined && settings.log_file !== null && typeof settings.log_file !== 'string') {
		errors.push('log_file must be a string or empty')
	}
	return errors
}

function registerController(socket, localPort, rinfo) {
	return {
		socket,
		localPort,
		address: rinfo.address,
		port: rinfo.port,
	}
}

function sendToController(client, message) {
	if (!client) {
		log('error', 'visca-ip.response.no-controller')
		return
	}
	client.socket.send(message, client.port, client.address, (error) => {
		if (error) {
			log('error', 'visca-ip.response.failed', {
				controller: `${client.address}:${client.port}`,
				error: error.message,
			})
		}
	})
}

function sendViscaResponse(client, sequence, payload) {
	sendToController(client, createViscaIpResponse(sequence, payload))
}

function translateViscaIdForSerial(payload, client, settings = config) {
	const result = Buffer.from(payload)
	const address = result[0]
	if (address < 0x81 || address > 0x87) {
		return result
	}

	// Companion's PVW override is shared by every configured UDP port.
	if (settings.customViscaId !== undefined) {
		result[0] = 0x80 + settings.customViscaId
	} else {
		const socketId = client.localPort - settings.port_udp + 1
		const mappedAddress = address + socketId - 1
		if (mappedAddress > 0x87) {
			throw new Error(`Mapped VISCA ID is out of range: ${mappedAddress.toString(16)}`)
		}
		result[0] = mappedAddress
	}
	return result
}

function translateViscaIdForIp(payload) {
	const result = Buffer.from(payload)
	if (result.length > 0 && result[0] >= 0x90 && result[0] <= 0xf0 && result[0] % 0x10 === 0) {
		result[0] = 0x90
	}
	return result
}

function isTallyCommand(payload) {
	return (
		payload.length === 8 &&
		payload[0] >= 0x81 &&
		payload[0] <= 0x87 &&
		payload[1] === 0x01 &&
		payload[2] === 0x7e &&
		payload[3] === 0x01 &&
		payload[4] === 0x0a &&
		payload[5] === 0x01 &&
		[0x00, 0x02, 0x03, 0x05, 0x06, 0x07].includes(payload[6]) &&
		payload[7] === 0xff
	)
}

function sendTallyAcknowledgements(client, sequence) {
	sendViscaResponse(client, sequence, Buffer.from([0x90, 0x41, 0xff]))
	sendViscaResponse(client, sequence, Buffer.from([0x90, 0x51, 0xff]))
}

function refreshCameraStatus(cameraId) {
	refreshGeneration += 1
	const generation = refreshGeneration
	cameraStateCache.clear()
	const cancelled = serialQueue.cancelPending(
		(job) => job.contexts.every((context) => context.internalRefresh && context.generation < generation),
		0x41
	)
	log('info', 'camera.refresh.start', { camera: cameraId, generation, cancelled })

	for (const inquiry of createCameraRefreshInquiries(cameraId)) {
		serialQueue.enqueue(
			inquiry,
			{
				internalRefresh: true,
				generation,
				cameraId,
				inquiry,
			},
			'inquiry'
		)
	}
}

function writeSerial(payload, transactionToken) {
	serialPort.write(Buffer.from(payload), (error) => {
		if (error) {
			log('error', 'serial.write.failed', { error: error.message })
			serialQueue.block()
		}
	})
	metrics.increment('serial.tx')
	log('info', 'serial.tx', { transaction: transactionToken ?? '-', bytes: payload.toString('hex') })
}

function forwardSerialResponse(message) {
	const response = Buffer.from(message)
	metrics.increment('serial.rx')
	log('info', 'serial.rx', { bytes: response.toString('hex') })
	responseRouter.handle(response)
}

function handleViscaIpMessage(message, client) {
	let packet
	try {
		packet = parseViscaIpMessage(message)
	} catch (error) {
		log('warn', 'visca-ip.packet.invalid', { error: error.message })
		return
	}

	if (packet.type === 0x0200) {
		if (packet.payload.length === 1 && packet.payload[0] === 0x01) {
			sendToController(client, createViscaIpMessage(0x0201, packet.sequence, Buffer.from([0x01])))
			log('debug', 'visca-ip.keepalive', {
				controller: `${client.address}:${client.port}`,
				sequence: packet.sequence,
			})
		} else {
			log('debug', 'visca-ip.control.unsupported', { sequence: packet.sequence, type: '0200' })
		}
		return
	}

	if (packet.type === 0x0120) {
		if (packet.payload.length === 6 && packet.payload[0] === 0x80 && packet.payload[4] >= 1 && packet.payload[4] <= 7) {
			const cameraId = packet.payload[4]
			const changed = config.customViscaId !== cameraId
			config.customViscaId = cameraId
			log('info', 'camera.select', { camera: cameraId, changed, sequence: packet.sequence })
			sendViscaResponse(client, packet.sequence, Buffer.from([0x90, 0x41, 0xff]))
			if (changed) {
				refreshCameraStatus(cameraId)
			}
		} else {
			log('warn', 'visca-ip.device-setting.unsupported')
		}
		return
	}

	if (packet.type !== 0x0100 && packet.type !== 0x0110) {
		log('warn', 'visca-ip.packet.unsupported', { type: `0x${packet.type.toString(16)}` })
		return
	}
	if (packet.payload.length === 0 || packet.payload[packet.payload.length - 1] !== 0xff) {
		log('warn', 'visca-ip.command.no-terminator')
		return
	}

	if (isTallyCommand(packet.payload)) {
		sendTallyAcknowledgements(client, packet.sequence)
		return
	}

	let serialPayload
	try {
		serialPayload = translateViscaIdForSerial(packet.payload, client)
	} catch (error) {
		log('warn', 'visca-ip.command.invalid', { error: error.message })
		return
	}

	const context = { client, sequence: packet.sequence }
	if (packet.type === 0x0110) {
		const cachedResponse = cameraStateCache.get(serialPayload)
		if (cachedResponse) {
			sendViscaResponse(client, packet.sequence, translateViscaIdForIp(cachedResponse))
			return
		}
		serialQueue.enqueue(serialPayload, context, 'inquiry')
	} else {
		cameraStateCache.clear()
		serialQueue.enqueue(serialPayload, context, 'command')
	}
}

function createMySocket(port) {
	const socket = udp.createSocket('udp4')
	udpSockets.push(socket)
	socket.on('error', (error) => {
		log('error', 'udp.socket.failed', { port, error: error.message })
		socket.close()
	})

	socket.on('message', (message, rinfo) => {
		const client = registerController(socket, port, rinfo)
		metrics.increment('visca-ip.rx')
		handleViscaIpMessage(message, client)
	})

	socket.on('listening', () => {
		const address = socket.address()
		log('info', 'udp.socket.listening', { address: `${address.address}:${address.port}` })
	})

	socket.bind(port)
	return socket
}

async function shutdown() {
	if (shuttingDown) {
		return
	}
	shuttingDown = true
	if (summaryTimer) {
		clearInterval(summaryTimer)
		summaryTimer = null
	}
	for (const socket of udpSockets) {
		try {
			socket.close()
		} catch {
			// The socket may already be closed after an UDP error.
		}
	}
	udpSockets.length = 0
	if (serialPort?.isOpen) {
		await new Promise((resolve) => serialPort.close(() => resolve()))
	}
	log('info', 'service.shutdown.complete')
	await closeFile()
}

function startup() {
	loadFile()
	const configErrors = validateConfig(config)
	if (configErrors.length > 0) {
		throw new Error(`Invalid configuration:\n- ${configErrors.join('\n- ')}`)
	}
	configureFile(config.log_file)
	log('info', 'startup.config', { config: JSON.stringify(config) })

	serialPort = new SerialPort(
		{
			path: config.port_serial,
			baudRate: config.baudRate,
		},
		(error) => {
			if (error) {
				log('error', 'serial.port.open.failed', { error: error.message })
			}
		}
	)
	serialPort.on('error', (error) => {
		log('error', 'serial.port.failed', { error: error.message })
		serialQueue.block()
	})

	const serialFrameParser = new SerialFrameParser(
		forwardSerialResponse,
		() => {
			metrics.increment('serial.standalone-terminator')
			log('debug', 'serial.standalone-terminator')
		},
		{
			onOverflow(maxBufferLength) {
				metrics.increment('serial.frame-buffer-overflow')
				log('error', 'serial.frame-buffer-overflow', { maxBytes: maxBufferLength })
			},
		}
	)
	serialPort.on('data', (data) => serialFrameParser.push(data))

	for (let index = 0; index < config.port_udp_count; index++) {
		createMySocket(config.port_udp + index)
	}

	summaryTimer = setInterval(() => {
		log('info', 'metrics.summary', metrics.snapshot())
		metrics.reset()
	}, 60000)
	summaryTimer.unref?.()

	process.once('SIGINT', async () => {
		await shutdown()
		process.exit(0)
	})
	process.once('SIGTERM', async () => {
		await shutdown()
		process.exit(0)
	})
}

module.exports = {
	isTallyCommand,
	responseCameraAddress,
	startup,
	shutdown,
	translateViscaIdForIp,
	translateViscaIdForSerial,
	validateConfig,
}
