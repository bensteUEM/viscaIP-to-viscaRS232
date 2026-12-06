function isGainSetting(payload) {
	return (
		payload.length === 9 &&
		payload[1] === 0x01 &&
		payload[2] === 0x04 &&
		(payload[3] === 0x43 || payload[3] === 0x44) &&
		payload[4] === 0x00 &&
		payload[5] === 0x00 &&
		payload[6] <= 0x0f &&
		payload[7] <= 0x0f &&
		payload[8] === 0xff
	)
}

function isPanTiltDrive(payload) {
	return payload.length >= 7 && payload[1] === 0x01 && payload[2] === 0x06 && payload[3] === 0x01
}

function isZoomCommand(payload) {
	return payload.length >= 6 && payload[1] === 0x01 && payload[2] === 0x04 && payload[3] === 0x07
}

function isMovementCommand(payload) {
	return isPanTiltDrive(payload) || isZoomCommand(payload)
}

function isMovementStop(payload) {
	return (
		(isPanTiltDrive(payload) && payload.length === 7 && payload[4] === 0x03 && payload[5] === 0x03) ||
		(isZoomCommand(payload) && payload.length === 6 && payload[4] === 0x00)
	)
}

class SerialCommandQueue {
	constructor({ onSend, onDrop, onJoin, onTimeout = () => {}, maxLength = 64, timeoutMs = 2000 }) {
		this.onSend = onSend
		this.onDrop = onDrop
		this.onJoin = onJoin
		this.onTimeout = onTimeout
		this.maxLength = maxLength
		this.timeoutMs = timeoutMs
		this.pending = []
		this.active = null
		this.nextToken = 1
		this.blocked = false
	}

	enqueue(payload, context, type) {
		const data = Buffer.from(payload)
		if (this.blocked) {
			this.onDrop(context, 0x03)
			return false
		}
		const key = `${data[0]}:${data.toString('hex')}`
		if (type === 'inquiry') {
			if (this.active?.type === 'inquiry' && this.active.key === key) {
				this.active.contexts.push(context)
				this.onJoin(this.active, context)
				return true
			}
			const queuedInquiry = this.pending.find((job) => job.type === 'inquiry' && job.key === key)
			if (queuedInquiry) {
				queuedInquiry.contexts.push(context)
				return true
			}
		}

		const gainKey = isGainSetting(data) ? `${data[0]}:${data[3]}` : null
		if (gainKey !== null) {
			const previousIndex = this.pending.findIndex((job) => job.gainKey === gainKey)
			if (previousIndex !== -1) {
				const [previous] = this.pending.splice(previousIndex, 1)
				this.drop(previous, 0x41)
			}
		}

		const job = { payload: data, contexts: [context], type, key, gainKey }
		if (type === 'command' && isMovementStop(data)) {
			// A stop supersedes queued movement for this camera, but never interrupts the active transaction.
			const retained = []
			for (const queued of this.pending) {
				if (queued.payload[0] === data[0] && isMovementCommand(queued.payload)) {
					this.drop(queued, 0x41)
				} else {
					retained.push(queued)
				}
			}
			this.pending = retained
		}

		if (this.pending.length >= this.maxLength) {
			this.onDrop(context, 0x03)
			return false
		}

		if (type === 'command' && isMovementStop(data)) {
			this.pending.unshift(job)
		} else {
			this.pending.push(job)
		}

		this.pump()
		return true
	}

	complete(token) {
		if (this.active?.token !== token) {
			return false
		}
		clearTimeout(this.active.timer)
		this.active = null
		this.blocked = false
		this.pump()
		return true
	}

	cancelPending(predicate, errorCode = 0x41) {
		const retained = []
		let cancelled = 0
		for (const job of this.pending) {
			if (predicate(job)) {
				this.drop(job, errorCode)
				cancelled += 1
			} else {
				retained.push(job)
			}
		}
		this.pending = retained
		return cancelled
	}

	block() {
		this.blocked = true
	}

	pump() {
		if (this.blocked || this.active || this.pending.length === 0) {
			return
		}
		const job = this.pending.shift()
		job.token = this.nextToken++
		this.active = job
		job.timer = setTimeout(() => {
			if (this.active?.token !== job.token) {
				return
			}
			// Hold the queue until a late response can be correlated or the process restarts.
			this.blocked = true
			this.onTimeout(job)
		}, this.timeoutMs)
		job.timer.unref?.()
		this.onSend(job)
	}

	drop(job, errorCode) {
		for (const context of job.contexts) {
			this.onDrop(context, errorCode)
		}
	}
}

module.exports = {
	SerialCommandQueue,
	isGainSetting,
	isMovementCommand,
	isMovementStop,
}
