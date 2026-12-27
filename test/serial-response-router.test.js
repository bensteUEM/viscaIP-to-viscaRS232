const assert = require('node:assert/strict')
const test = require('node:test')

const { SerialResponseRouter } = require('../lib/serial-response-router')

function createRouter() {
	const delivered = []
	const warnings = []
	return {
		delivered,
		router: new SerialResponseRouter(
			(context, response) => delivered.push({ context, response }),
			(message) => warnings.push(message)
		),
		warnings,
	}
}

test('routes ACK and completion to the originating controller', () => {
	const { delivered, router } = createRouter()
	const context = { client: 'marshall', sequence: 0x12345678 }

	router.addCommand(Buffer.from('810106010303ff', 'hex'), context)
	router.handle(Buffer.from('9041ff', 'hex'))
	router.handle(Buffer.from('9051ff', 'hex'))

	assert.deepEqual(
		delivered.map(({ context: sent, response }) => [[sent.client, sent.sequence], response.toString('hex')]),
		[
			[['marshall', 0x12345678], '9041ff'],
			[['marshall', 0x12345678], '9051ff'],
		]
	)
})

test('fans out matching inquiry responses with each controller context', () => {
	const { delivered, router } = createRouter()
	const marshall = { client: 'marshall', sequence: 12 }
	const companion = { client: 'companion', sequence: 81 }
	const inquiry = Buffer.from('82090443ff', 'hex')

	assert.equal(router.addInquiry(inquiry, marshall), true)
	assert.equal(router.addInquiry(inquiry, companion), false)
	router.handle(Buffer.from('a0500003ff', 'hex'))

	assert.deepEqual(
		delivered.map(({ context, response }) => [context, response.toString('hex')]),
		[
			[marshall, 'a0500003ff'],
			[companion, 'a0500003ff'],
		]
	)
})

test('routes serial errors to the oldest matching pending request', () => {
	const { delivered, router } = createRouter()
	const inquiry = { client: 'companion', sequence: 7 }
	const command = { client: 'marshall', sequence: 8 }

	router.addInquiry(Buffer.from('81090443ff', 'hex'), inquiry)
	router.addCommand(Buffer.from('810106010303ff', 'hex'), command)
	router.handle(Buffer.from('906002ff', 'hex'))

	assert.deepEqual(
		delivered.map(({ context }) => context),
		[inquiry]
	)
})

test('routes an error after ACK to the acknowledged command', () => {
	const { delivered, router, warnings } = createRouter()
	const context = { client: 'marshall', sequence: 0x12345678 }

	router.addCommand(Buffer.from('810106010303ff', 'hex'), context)
	router.handle(Buffer.from('9041ff', 'hex'))
	router.handle(Buffer.from('906002ff', 'hex'))

	assert.deepEqual(
		delivered.map(({ context: sent, response }) => [[sent.client, sent.sequence], response.toString('hex')]),
		[
			[['marshall', 0x12345678], '9041ff'],
			[['marshall', 0x12345678], '906002ff'],
		]
	)
	assert.deepEqual(warnings, [])
})

test('preserves repeated ACK socket numbers until each completion arrives', () => {
	const { delivered, router, warnings } = createRouter()
	const first = { client: 'marshall', sequence: 1 }
	const second = { client: 'companion', sequence: 2 }

	router.addCommand(Buffer.from('810106010303ff', 'hex'), first)
	router.handle(Buffer.from('9041ff', 'hex'))
	router.addCommand(Buffer.from('810106010303ff', 'hex'), second)
	router.handle(Buffer.from('9041ff', 'hex'))

	router.handle(Buffer.from('9051ff', 'hex'))
	router.handle(Buffer.from('9051ff', 'hex'))

	assert.deepEqual(
		delivered.filter(({ response }) => response[1] === 0x51).map(({ context }) => context.sequence),
		[1, 2]
	)
	assert.deepEqual(warnings, [])
})

test('warns and leaves no fabricated response for unmatched serial replies', () => {
	const { delivered, router, warnings } = createRouter()

	router.handle(Buffer.from('9041ff', 'hex'))

	assert.equal(delivered.length, 0)
	assert.deepEqual(warnings, ['Received VISCA ACK without a matching command'])
})

test('does not match completions across cameras or socket numbers', () => {
	const { delivered, router, warnings } = createRouter()
	const context = { client: 'marshall', sequence: 0x12345678 }

	router.addCommand(Buffer.from('810106010303ff', 'hex'), context)
	router.handle(Buffer.from('9041ff', 'hex'))
	router.handle(Buffer.from('9052ff', 'hex'))

	assert.equal(delivered.length, 1)
	assert.deepEqual(warnings, ['Received VISCA completion without a matching ACK'])

	router.handle(Buffer.from('a051ff', 'hex'))
	assert.equal(delivered.length, 1)
	assert.deepEqual(warnings, [
		'Received VISCA completion without a matching ACK',
		'Received VISCA completion without a matching ACK',
	])
})
