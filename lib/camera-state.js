const STATUS_INQUIRY_CODES = [0x35, 0x43, 0x44]

function createCameraRefreshInquiries(cameraId) {
	if (!Number.isInteger(cameraId) || cameraId < 1 || cameraId > 7) {
		throw new RangeError('Camera ID must be an integer from 1 to 7')
	}

	const address = 0x80 + cameraId
	return STATUS_INQUIRY_CODES.map((command) => Buffer.from([address, 0x09, 0x04, command, 0xff]))
}

function inquiryKey(payload) {
	return Buffer.from(payload).toString('hex')
}

class CameraStateCache {
	constructor() {
		this.responses = new Map()
	}

	get(inquiry) {
		const response = this.responses.get(inquiryKey(inquiry))
		return response ? Buffer.from(response) : null
	}

	set(inquiry, response) {
		this.responses.set(inquiryKey(inquiry), Buffer.from(response))
	}

	clear() {
		this.responses.clear()
	}
}

module.exports = { CameraStateCache, createCameraRefreshInquiries }
