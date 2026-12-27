class SerialFrameParser {
	constructor(onFrame, onStandalone = () => {}, { maxBufferLength = 4096, onOverflow = () => {} } = {}) {
		this.onFrame = onFrame
		this.onStandalone = onStandalone
		this.maxBufferLength = maxBufferLength
		this.onOverflow = onOverflow
		this.buffer = Buffer.alloc(0)
	}

	push(data) {
		this.buffer = Buffer.concat([this.buffer, Buffer.from(data)])

		while (true) {
			const terminatorIndex = this.buffer.indexOf(0xff)
			if (terminatorIndex === -1) {
				break
			}

			const frame = Buffer.from(this.buffer.subarray(0, terminatorIndex + 1))
			this.buffer = Buffer.from(this.buffer.subarray(terminatorIndex + 1))
			if (frame.length === 1) {
				this.onStandalone()
				continue
			}
			this.onFrame(frame)
		}

		if (this.buffer.length > this.maxBufferLength) {
			this.buffer = Buffer.alloc(0)
			this.onOverflow(this.maxBufferLength)
		}
	}

	reset() {
		this.buffer = Buffer.alloc(0)
	}
}

module.exports = { SerialFrameParser }
