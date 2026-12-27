const LOG_LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }
const fs = require('fs')
const path = require('path')

let logFile = null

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
		return
	}

	logFile = path.resolve(filePath)
	fs.mkdirSync(path.dirname(logFile), { recursive: true })
	fs.writeFileSync(logFile, '', 'utf8')
}

function log(level, event, fields) {
	if (LOG_LEVELS[level] < LOG_LEVELS[getLogLevel()]) {
		return
	}
	const method = level === 'debug' ? 'log' : level
	const line = formatLog(level, event, fields)
	console[method](line)
	if (logFile) {
		fs.appendFileSync(logFile, `${line}\n`, 'utf8')
	}
}

module.exports = { configureFile, formatLog, log }
