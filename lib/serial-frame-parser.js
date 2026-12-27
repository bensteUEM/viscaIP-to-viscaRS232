class SerialFrameParser {
	constructor(onFrame, onStandalone = () => {}) {
		this.onFrame = onFrame
		this.onStandalone = onStandalone
		this.buffer = Buffer.alloc(0)
	}

	push(data) {
		this.buffer = Buffer.concat([this.buffer, Buffer.from(data)])

		while (true) {
			const terminatorIndex = this.buffer.indexOf(0xff)
			if (terminatorIndex === -1) {
				return
			}

			const frame = Buffer.from(this.buffer.subarray(0, terminatorIndex + 1))
			this.buffer = Buffer.from(this.buffer.subarray(terminatorIndex + 1))
			if (frame.length === 1) {
				this.onStandalone()
				continue
			}
			this.onFrame(frame)
		}
	}

	reset() {
		this.buffer = Buffer.alloc(0)
	}
}

module.exports = { SerialFrameParser }
