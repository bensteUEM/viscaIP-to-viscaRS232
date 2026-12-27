const { SerialPort } = require('serialport')
const udp = require('dgram')
const fs = require('fs')
const path = require('path')
const { createViscaIpMessage, createViscaIpResponse, parseViscaIpMessage } = require('./visca-ip')
const { SerialResponseRouter, responseCameraAddress } = require('./serial-response-router')
const { SerialCommandQueue } = require('./serial-command-queue')
const { CameraStateCache, createCameraRefreshInquiries } = require('./camera-state')
const { SerialFrameParser } = require('./serial-frame-parser')
const { log } = require('./logger')
const { Metrics } = require('./metrics')

const config = {
	port_udp: 52381,
	port_udp_count: 2,
	port_serial: '/dev/ttyUSB0',
	baudRate: 9600,
	customViscaId: undefined,
}

const cameraStateCache = new CameraStateCache()
const metrics = new Metrics()

let serialPort
let refreshGeneration = 0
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
				console.warn(
					`Camera status inquiry failed: camera=${context.cameraId} generation=${context.generation} inquiry=${context.inquiry.toString(
						'hex'
					)} response=${response.toString('hex')}`
				)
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
		console.error(
			`No VISCA response for serial transaction ${job.token} (${job.payload.toString(
				'hex'
			)}${
				refreshContext
					? ` camera=${refreshContext.cameraId} generation=${refreshContext.generation}`
					: ''
			}); queue is paused until a late response arrives or the process restarts`
		)
	},
})

function loadFile() {
	try {
		const rawdata = fs.readFileSync(path.join(__dirname, '..', 'config.json'))
		const fileConfig = JSON.parse(rawdata)

		for (const key of ['port_udp', 'port_udp_count', 'port_serial', 'baudRate']) {
			if (fileConfig[key] !== undefined) {
				config[key] = fileConfig[key]
			}
		}
	} catch (error) {
		console.error('Error loading config file:', error.message)
	}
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
		console.error('Cannot send VISCA-IP response: no controller context')
		return
	}
	client.socket.send(message, client.port, client.address, (error) => {
		if (error) {
			console.error(`Error sending UDP response to ${client.address}:${client.port}:`, error.message)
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
			console.error('Error writing to serial port:', error.message)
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
		console.warn('Ignoring invalid VISCA-IP message:', error.message)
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
			console.warn('Ignoring unsupported VISCA device setting command')
		}
		return
	}

	if (packet.type !== 0x0100 && packet.type !== 0x0110) {
		console.warn(`Ignoring unsupported VISCA-IP message type 0x${packet.type.toString(16)}`)
		return
	}
	if (packet.payload.length === 0 || packet.payload[packet.payload.length - 1] !== 0xff) {
		console.warn('Ignoring VISCA command without a terminator')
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
		console.warn('Ignoring VISCA command:', error.message)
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
	socket.on('error', (error) => {
		console.error(`UDP socket error on port ${port}:`, error.message)
		socket.close()
	})

	socket.on('message', (message, rinfo) => {
		const client = registerController(socket, port, rinfo)
		metrics.increment('visca-ip.rx')
		handleViscaIpMessage(message, client)
	})

	socket.on('listening', () => {
		const address = socket.address()
		console.log(`Socket listening at: ${address.address}:${address.port}`)
	})

	socket.bind(port)
	return socket
}

function startup() {
	loadFile()
	log('info', 'startup.config', { config: JSON.stringify(config) })

	serialPort = new SerialPort(
		{
			path: config.port_serial,
			baudRate: config.baudRate,
		},
		(error) => {
			if (error) {
				console.error('Error opening serial port:', error.message)
			}
		}
	)
	serialPort.on('error', (error) => {
		console.error('Serial port error:', error.message)
		serialQueue.block()
	})

	const serialFrameParser = new SerialFrameParser(forwardSerialResponse, () => {
		metrics.increment('serial.standalone-terminator')
		log('debug', 'serial.standalone-terminator')
	})
	serialPort.on('data', (data) => serialFrameParser.push(data))

	for (let index = 0; index < config.port_udp_count; index++) {
		createMySocket(config.port_udp + index)
	}

	const summaryTimer = setInterval(() => {
		log('info', 'metrics.summary', metrics.snapshot())
		metrics.reset()
	}, 60000)
	summaryTimer.unref?.()
}

module.exports = {
	isTallyCommand,
	responseCameraAddress,
	startup,
	translateViscaIdForIp,
	translateViscaIdForSerial,
}
