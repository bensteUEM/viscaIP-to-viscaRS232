function responseCameraAddress(serialAddress) {
	const cameraId = serialAddress - 0x80
	return cameraId >= 1 && cameraId <= 7 ? 0x80 + cameraId * 0x10 : null
}

class SerialResponseRouter {
	constructor(sendResponse, onUnmatched = () => {}, onReleased = () => {}) {
		this.sendResponse = sendResponse
		this.onUnmatched = onUnmatched
		this.onReleased = onReleased
		this.pendingCommands = []
		this.pendingInquiryGroups = []
		this.inquiryGroupsByPayload = new Map()
		this.pendingOperations = []
		this.commandSockets = new Map()
	}

	addInquiry(payload, context) {
		const key = `${payload[0]}:${payload.toString('hex')}`
		let group = this.inquiryGroupsByPayload.get(key)
		if (group) {
			group.contexts.push(context)
			return false
		}

		group = { key, cameraAddress: responseCameraAddress(payload[0]), contexts: [context] }
		this.inquiryGroupsByPayload.set(key, group)
		this.pendingInquiryGroups.push(group)
		this.pendingOperations.push({ type: 'inquiry', request: group })
		return true
	}

	addCommand(payload, context) {
		const request = {
			...context,
			cameraAddress: responseCameraAddress(payload[0]),
		}
		this.pendingCommands.push(request)
		this.pendingOperations.push({ type: 'command', request })
	}

	handle(message) {
		const response = Buffer.from(message)
		if (response.length < 2) {
			this.onUnmatched('Received incomplete VISCA response')
			return
		}

		const responseType = response[1] & 0xf0
		const cameraAddress = response[0]

		if (responseType === 0x40 && response.length === 3) {
			const context = this.takePendingCommand(cameraAddress)
			if (!context) {
				this.onUnmatched('Received VISCA ACK without a matching command')
				return
			}
			const socketNumber = response[1] & 0x0f
			// Keep the request context for the later completion; the serial queue can advance after this ACK.
			const key = `${cameraAddress}:${socketNumber}`
			const contexts = this.commandSockets.get(key) ?? []
			contexts.push(context)
			this.commandSockets.set(key, contexts)
			this.sendResponse(context, response)
			this.onReleased(context)
			return
		}

		if (responseType === 0x50 && response.length === 3) {
			const socketNumber = response[1] & 0x0f
			const key = `${cameraAddress}:${socketNumber}`
			const contexts = this.commandSockets.get(key)
			if (!contexts?.length) {
				this.onUnmatched('Received VISCA completion without a matching ACK')
				return
			}
			const context = contexts.shift()
			if (contexts.length === 0) {
				this.commandSockets.delete(key)
			}
			this.sendResponse(context, response)
			return
		}

		if (responseType === 0x60) {
			const socketEntry = [...this.commandSockets.entries()].find(([key]) =>
				key.startsWith(`${cameraAddress}:`)
			)
			if (socketEntry) {
				const [key, contexts] = socketEntry
				const context = contexts.shift()
				if (contexts.length === 0) {
					this.commandSockets.delete(key)
				}
				this.sendResponse(context, response)
				this.onReleased(context)
				return
			}
			const operation = this.takePendingOperation(cameraAddress)
			if (operation) {
				for (const context of operation.contexts) {
					this.sendResponse(context, response)
					this.onReleased(context)
				}
				return
			}
			this.onUnmatched('Received VISCA error without a matching request')
			return
		}

		if (responseType === 0x50) {
			const group = this.takePendingInquiry(cameraAddress)
			if (!group) {
				this.onUnmatched('Received VISCA inquiry response without a matching request')
				return
			}
			for (const context of group.contexts) {
				this.sendResponse(context, response)
				this.onReleased(context)
			}
			return
		}

		const context = this.takePendingCommand(cameraAddress)
		if (context) {
			this.sendResponse(context, response)
			this.onReleased(context)
		} else {
			this.onUnmatched('Received VISCA response without a matching request')
		}
	}

	takePendingCommand(cameraAddress) {
		const index = this.pendingCommands.findIndex((entry) => entry.cameraAddress === cameraAddress)
		if (index === -1) {
			return null
		}
		const [request] = this.pendingCommands.splice(index, 1)
		this.removePendingOperation('command', request)
		return request
	}

	takePendingInquiry(cameraAddress) {
		const index = this.pendingInquiryGroups.findIndex((entry) => entry.cameraAddress === cameraAddress)
		if (index === -1) {
			return null
		}
		const [group] = this.pendingInquiryGroups.splice(index, 1)
		this.inquiryGroupsByPayload.delete(group.key)
		this.removePendingOperation('inquiry', group)
		return group
	}

	takePendingOperation(cameraAddress) {
		const index = this.pendingOperations.findIndex((operation) => operation.request.cameraAddress === cameraAddress)
		if (index === -1) {
			return null
		}
		const [operation] = this.pendingOperations.splice(index, 1)
		if (operation.type === 'command') {
			this.removeFromList(this.pendingCommands, operation.request)
			return { contexts: [operation.request] }
		}

		this.removeFromList(this.pendingInquiryGroups, operation.request)
		this.inquiryGroupsByPayload.delete(operation.request.key)
		return { contexts: operation.request.contexts }
	}

	removePendingOperation(type, request) {
		const index = this.pendingOperations.findIndex(
			(operation) => operation.type === type && operation.request === request
		)
		if (index !== -1) {
			this.pendingOperations.splice(index, 1)
		}
	}

	removeFromList(list, entry) {
		const index = list.indexOf(entry)
		if (index !== -1) {
			list.splice(index, 1)
		}
	}
}

module.exports = { SerialResponseRouter, responseCameraAddress }
