const assert = require('node:assert/strict')
const test = require('node:test')

const { formatLog } = require('../lib/logger')

test('formats structured logs with timestamp, level, event, and fields', () => {
	const line = formatLog('info', 'serial.tx', { transaction: 12, bytes: '81040720ff' })

	assert.match(line, /^\d{4}-\d{2}-\d{2}T.*Z level=INFO event=serial\.tx /)
	assert.match(line, /transaction=12/)
	assert.match(line, /bytes=81040720ff/)
})
