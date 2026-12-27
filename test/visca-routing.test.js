const assert = require('node:assert/strict')
const test = require('node:test')

const {
	isTallyCommand,
	responseCameraAddress,
	translateViscaIdForIp,
	translateViscaIdForSerial,
	validateConfig,
} = require('../lib/bridge')

test('maps port-specific VISCA IDs onto the serial camera bus', () => {
	const command = Buffer.from('810106010303ff', 'hex')

	assert.equal(translateViscaIdForSerial(command, { localPort: 52382 }, { port_udp: 52381 })[0], 0x82)
})

test('uses the shared PVW camera ID on every UDP port', () => {
	const command = Buffer.from('8109044300ff', 'hex')
	const settings = { port_udp: 52381, customViscaId: 4 }

	assert.equal(translateViscaIdForSerial(command, { localPort: 52381 }, settings)[0], 0x84)
	assert.equal(translateViscaIdForSerial(command, { localPort: 52382 }, settings)[0], 0x84)
})

test('normalizes serial replies from cameras 2 through 7 for the IP controller', () => {
	assert.equal(responseCameraAddress(0x82), 0xa0)
	assert.equal(translateViscaIdForIp(Buffer.from('a0500203ff', 'hex'))[0], 0x90)
})

test('recognizes only CV620 tally commands as locally acknowledged', () => {
	assert.equal(isTallyCommand(Buffer.from('81017e010a0102ff', 'hex')), true)
	assert.equal(isTallyCommand(Buffer.from('81017e010a0104ff', 'hex')), false)
})

test('accepts the documented configuration and rejects invalid ranges', () => {
	assert.deepEqual(
		validateConfig({
			port_udp: 52381,
			port_udp_count: 2,
			port_serial: '/dev/ttyUSB0',
			baudRate: 9600,
			log_file: '',
		}),
		[]
	)

	assert.deepEqual(
		validateConfig({
			port_udp: 65535,
			port_udp_count: 2,
			port_serial: '',
			baudRate: 0,
			log_file: 123,
		}),
		[
			'configured UDP port range exceeds 65535',
			'port_serial must be a non-empty string',
			'baudRate must be an integer from 1200 to 4000000',
			'log_file must be a string or empty',
		]
	)
})
