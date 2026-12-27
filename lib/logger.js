const LOG_LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }
const fs = require('fs')
const path = require('path')

let logFile = null
let logStream = null

function formatLog(level, event, fields = {}) {
	const parts = [`${new Date().toISOString()}`, `level=${level.toUpperCase()}`, `event=${event}`]
	for (const [key, value] of Object.entries(fields)) {
		if (value === undefined || value === null) {
			continue
		}
		parts.push(`${key}=${String(value).replace(/\s+/g, '_')}`)
	}
	return parts.join(' ')
}

function getLogLevel() {
	return LOG_LEVELS[process.env.LOG_LEVEL?.toLowerCase()] ? process.env.LOG_LEVEL.toLowerCase() : 'info'
}

function configureFile(filePath) {
	if (!filePath) {
		logFile = null
		if (logStream) {
			logStream.destroy()
			logStream = null
		}
		return
	}

	logFile = path.resolve(filePath)
	fs.mkdirSync(path.dirname(logFile), { recursive: true })
	if (logStream) {
		logStream.destroy()
	}
	logStream = fs.createWriteStream(logFile, { flags: 'w', encoding: 'utf8' })
}

function closeFile() {
	return new Promise((resolve) => {
		if (!logStream) {
			resolve()
			return
		}
		const stream = logStream
		logStream = null
		logFile = null
		stream.end(() => resolve())
	})
}

function log(level, event, fields) {
	if (LOG_LEVELS[level] < LOG_LEVELS[getLogLevel()]) {
		return
	}
	const method = level === 'debug' ? 'log' : level
	const line = formatLog(level, event, fields)
	console[method](line)
	if (logStream) {
		logStream.write(`${line}\n`)
	}
}

module.exports = { closeFile, configureFile, formatLog, log }
