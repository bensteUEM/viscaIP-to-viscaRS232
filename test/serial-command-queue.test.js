const assert = require('node:assert/strict')
const test = require('node:test')

const { SerialCommandQueue } = require('../lib/serial-command-queue')

function createQueue(options = {}) {
	const sent = []
	const dropped = []
	const joined = []
	const queue = new SerialCommandQueue({
		onSend: (job) => sent.push(job),
		onDrop: (context, code) => dropped.push({ context, code }),
		onJoin: (job, context) => joined.push({ job, context }),
		...options,
	})
	return { dropped, joined, queue, sent }
}

test('sends one serial transaction at a time until its response releases the slot', () => {
	const { queue, sent } = createQueue()
	const first = { id: 'first' }
	const second = { id: 'second' }

	queue.enqueue(Buffer.from('810106010303ff', 'hex'), first, 'command')
	queue.enqueue(Buffer.from('81090443ff', 'hex'), second, 'inquiry')

	assert.equal(sent.length, 1)
	assert.equal(sent[0].contexts[0], first)
	assert.equal(queue.pending.length, 1)

	queue.complete(sent[0].token)

	assert.equal(sent.length, 2)
	assert.equal(sent[1].contexts[0], second)
})

test('coalesces queued absolute red/blue gain settings to the newest value', () => {
	const { dropped, queue, sent } = createQueue()
	const first = { id: 'old-gain' }
	const latest = { id: 'latest-gain' }

	queue.enqueue(Buffer.from('810106010303ff', 'hex'), { id: 'blocker' }, 'command')
	queue.enqueue(Buffer.from('8101044300000102ff', 'hex'), first, 'command')
	queue.enqueue(Buffer.from('8101044300000304ff', 'hex'), latest, 'command')

	assert.deepEqual(dropped, [{ context: first, code: 0x41 }])
	queue.complete(sent[0].token)

	assert.equal(sent[1].payload.toString('hex'), '8101044300000304ff')
	assert.equal(sent[1].contexts[0], latest)
})

test('prioritizes pan/tilt stop and cancels queued movement for that camera', () => {
	const { dropped, queue, sent } = createQueue()
	const moving = { id: 'moving' }
	const stop = { id: 'stop' }

	queue.enqueue(Buffer.from('81090443ff', 'hex'), { id: 'blocker' }, 'inquiry')
	queue.enqueue(Buffer.from('8101060106050303ff', 'hex'), moving, 'command')
	queue.enqueue(Buffer.from('810106010303ff', 'hex'), stop, 'command')

	assert.deepEqual(dropped, [{ context: moving, code: 0x41 }])
	queue.complete(sent[0].token)

	assert.equal(sent[1].payload.toString('hex'), '810106010303ff')
	assert.equal(sent[1].contexts[0], stop)
})

test('joins identical in-flight inquiries so one camera result can answer both clients', () => {
	const { joined, queue, sent } = createQueue()
	const first = { id: 'first' }
	const second = { id: 'second' }
	const inquiry = Buffer.from('81090443ff', 'hex')

	queue.enqueue(inquiry, first, 'inquiry')
	queue.enqueue(inquiry, second, 'inquiry')

	assert.equal(sent.length, 1)
	assert.deepEqual(joined, [{ job: sent[0], context: second }])
	assert.deepEqual(sent[0].contexts, [first, second])
})

test('rejects new work with VISCA buffer-full error when the queue is bounded', () => {
	const { dropped, queue } = createQueue({ maxLength: 1 })

	queue.enqueue(Buffer.from('810106010303ff', 'hex'), { id: 'active' }, 'command')
	queue.enqueue(Buffer.from('81090443ff', 'hex'), { id: 'queued' }, 'inquiry')
	queue.enqueue(Buffer.from('81090444ff', 'hex'), { id: 'rejected' }, 'inquiry')

	assert.deepEqual(dropped, [{ context: { id: 'rejected' }, code: 0x03 }])
})

test('blocks subsequent commands after a response timeout until the late reply arrives', async () => {
	const timedOut = []
	const { dropped, queue, sent } = createQueue({
		onTimeout: (job) => timedOut.push(job),
		timeoutMs: 10,
	})
	const command = { id: 'no-response' }

	queue.enqueue(Buffer.from('810106010303ff', 'hex'), command, 'command')
	await new Promise((resolve) => setTimeout(resolve, 20))

	assert.equal(timedOut.length, 1)
	assert.equal(queue.blocked, true)
	assert.equal(queue.enqueue(Buffer.from('81090443ff', 'hex'), { id: 'blocked' }, 'inquiry'), false)
	assert.deepEqual(dropped, [{ context: { id: 'blocked' }, code: 0x03 }])

	queue.complete(sent[0].token)
	assert.equal(queue.blocked, false)
})

test('cancels superseded pending camera refreshes without touching the active request', () => {
	const { dropped, queue, sent } = createQueue()
	const activeRefresh = { internalRefresh: true, generation: 1 }
	const oldRefresh = { internalRefresh: true, generation: 1 }
	const newRefresh = { internalRefresh: true, generation: 2 }

	queue.enqueue(Buffer.from('81090435ff', 'hex'), activeRefresh, 'inquiry')
	queue.enqueue(Buffer.from('81090443ff', 'hex'), oldRefresh, 'inquiry')
	queue.enqueue(Buffer.from('81090444ff', 'hex'), newRefresh, 'inquiry')

	const cancelled = queue.cancelPending((job) =>
		job.contexts.every((context) => context.internalRefresh && context.generation < 2)
	)

	assert.equal(cancelled, 1)
	assert.equal(sent.length, 1)
	assert.deepEqual(dropped, [{ context: oldRefresh, code: 0x41 }])
})
