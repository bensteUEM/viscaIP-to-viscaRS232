const assert = require('node:assert/strict')
const test = require('node:test')

const { SerialFrameParser } = require('../lib/serial-frame-parser')

test('splits concatenated serial frames and carries incomplete bytes across chunks', () => {
	const frames = []
	const parser = new SerialFrameParser((frame) => frames.push(frame))

	parser.push(Buffer.from('9041ffa051', 'hex'))
	parser.push(Buffer.from('ff', 'hex'))

	assert.deepEqual(
		frames.map((frame) => frame.toString('hex')),
		['9041ff', 'a051ff']
	)
})

test('resets incomplete state after parser reset', () => {
	const frames = []
	const parser = new SerialFrameParser((frame) => frames.push(frame))

	parser.push(Buffer.from([0xff]))
	parser.push(Buffer.from('9041', 'hex'))
	parser.reset()
	parser.push(Buffer.from('9051ff', 'hex'))

	assert.deepEqual(
		frames.map((frame) => frame.toString('hex')),
		['9051ff']
	)
})

test('drops oversized incomplete buffers and reports overflow', () => {
	let overflowLength = null
	const parser = new SerialFrameParser(
		() => {},
		() => {},
		{
			maxBufferLength: 8,
			onOverflow: (length) => {
				overflowLength = length
			},
		}
	)

	parser.push(Buffer.from('9041', 'hex'))
	parser.push(Buffer.from('00000000000000', 'hex'))

	assert.equal(overflowLength, 8)
	parser.push(Buffer.from('9051ff', 'hex'))
	assert.equal(parser.buffer.length, 0)
})

test('reports standalone terminators separately from complete frames', () => {
	let standaloneCount = 0
	const frames = []
	const parser = new SerialFrameParser(
		(frame) => frames.push(frame),
		() => {
			standaloneCount += 1
		}
	)

	parser.push(Buffer.from([0xff]))
	parser.push(Buffer.from('9041ff', 'hex'))

	assert.equal(standaloneCount, 1)
	assert.deepEqual(
		frames.map((frame) => frame.toString('hex')),
		['9041ff']
	)
})
