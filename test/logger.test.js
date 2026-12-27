const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { closeFile, configureFile, formatLog, log } = require('../lib/logger')

test('formats structured logs with timestamp, level, event, and fields', () => {
	const line = formatLog('info', 'serial.tx', { transaction: 12, bytes: '81040720ff' })

	assert.match(line, /^\d{4}-\d{2}-\d{2}T.*Z level=INFO event=serial\.tx /)
	assert.match(line, /transaction=12/)
	assert.match(line, /bytes=81040720ff/)
})

test('clears and writes configured log files on startup', async () => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'visca-logger-'))
	const logPath = path.join(directory, 'bridge.log')
	fs.writeFileSync(logPath, 'old output\n')

	configureFile(logPath)
	log('info', 'serial.tx', { transaction: 3, bytes: '81040720ff' })
	await closeFile()

	const content = fs.readFileSync(logPath, 'utf8')
	assert.doesNotMatch(content, /old output/)
	assert.match(content, /level=INFO event=serial\.tx/)
	assert.match(content, /transaction=3/)

	configureFile(undefined)
	fs.rmSync(directory, { recursive: true })
})
