const CAMERA_STATUS_INQUIRIES = [
	[0x09, 0x06, 0x12], // Pan/tilt position
	[0x09, 0x04, 0x47], // Zoom position
	[0x09, 0x04, 0x38], // Focus mode
	[0x09, 0x04, 0x48], // Focus position
	[0x09, 0x04, 0x39], // Exposure mode
	[0x09, 0x04, 0x4a], // Shutter speed
	[0x09, 0x04, 0x4b], // Iris
	[0x09, 0x04, 0x4c], // Gain
	[0x09, 0x04, 0x4d], // Brightness
	[0x09, 0x04, 0x3e], // Exposure compensation on/off
	[0x09, 0x04, 0x4e], // Exposure compensation level
	[0x09, 0x04, 0x33], // Backlight compensation
	[0x09, 0x04, 0x35], // White-balance mode
	[0x09, 0x04, 0x43], // Red gain
	[0x09, 0x04, 0x44], // Blue gain
]

function createCameraRefreshInquiries(cameraId) {
	if (!Number.isInteger(cameraId) || cameraId < 1 || cameraId > 7) {
		throw new RangeError('Camera ID must be an integer from 1 to 7')
	}

	const address = 0x80 + cameraId
	return CAMERA_STATUS_INQUIRIES.map((command) => Buffer.from([address, ...command, 0xff]))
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
