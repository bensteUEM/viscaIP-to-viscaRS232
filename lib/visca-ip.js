const HEADER_SIZE = 8
const VISCA_RESPONSE_TYPE = 0x0111

function parseViscaIpMessage(message) {
	const bytes = Buffer.from(message)
	if (bytes.length < HEADER_SIZE) {
		throw new Error(`VISCA-IP message is shorter than its ${HEADER_SIZE}-byte header`)
	}

	const payloadLength = bytes.readUInt16BE(2)
	if (bytes.length !== HEADER_SIZE + payloadLength) {
		throw new Error(
			`VISCA-IP payload length mismatch: header says ${payloadLength}, received ${bytes.length - HEADER_SIZE}`
		)
	}

	// VISCA-IP uses an 8-byte header: type, payload length, then request sequence.
	return {
		type: bytes.readUInt16BE(0),
		payloadLength,
		sequence: bytes.readUInt32BE(4),
		payload: bytes.subarray(HEADER_SIZE),
	}
}

function createViscaIpMessage(type, sequence, payload) {
	const data = Buffer.from(payload)
	if (!Number.isInteger(type) || type < 0 || type > 0xffff) {
		throw new RangeError('VISCA-IP type must be a 16-bit unsigned integer')
	}
	if (!Number.isInteger(sequence) || sequence < 0 || sequence > 0xffffffff) {
		throw new RangeError('VISCA-IP sequence must be a 32-bit unsigned integer')
	}
	if (data.length > 0xffff) {
		throw new RangeError('VISCA-IP payload must not exceed 65535 bytes')
	}

	const message = Buffer.alloc(HEADER_SIZE + data.length)
	message.writeUInt16BE(type, 0)
	message.writeUInt16BE(data.length, 2)
	message.writeUInt32BE(sequence, 4)
	data.copy(message, HEADER_SIZE)
	return message
}

function createViscaIpResponse(sequence, payload) {
	return createViscaIpMessage(VISCA_RESPONSE_TYPE, sequence, payload)
}

module.exports = {
	VISCA_RESPONSE_TYPE,
	createViscaIpMessage,
	createViscaIpResponse,
	parseViscaIpMessage,
}
