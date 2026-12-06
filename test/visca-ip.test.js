const assert = require('node:assert/strict')
const test = require('node:test')

const {
	createViscaIpMessage,
	createViscaIpResponse,
	parseViscaIpMessage,
} = require('../lib/visca-ip')

test('parses VISCA-IP command headers, payload, and sequence', () => {
	const message = Buffer.from('011000058765432181090400ff', 'hex')

	assert.deepEqual(parseViscaIpMessage(message), {
		type: 0x0110,
		payloadLength: 5,
		sequence: 0x87654321,
		payload: Buffer.from('81090400ff', 'hex'),
	})
})

test('creates a VISCA-IP response with the request sequence', () => {
	const response = createViscaIpResponse(0x10203040, Buffer.from('90500102ff', 'hex'))

	assert.deepEqual(parseViscaIpMessage(response), {
		type: 0x0111,
		payloadLength: 5,
		sequence: 0x10203040,
		payload: Buffer.from('90500102ff', 'hex'),
	})
})

test('preserves a zero sequence for the Companion camera-switch command', () => {
	const request = createViscaIpMessage(0x0120, 0, Buffer.from('8001000402ff', 'hex'))

	assert.equal(parseViscaIpMessage(request).sequence, 0)
})

test('rejects short headers and mismatched payload lengths', () => {
	assert.throws(() => parseViscaIpMessage(Buffer.from('01100000', 'hex')), /shorter/)
	assert.throws(() => parseViscaIpMessage(Buffer.from('011000060000000181ff', 'hex')), /length mismatch/)
})
