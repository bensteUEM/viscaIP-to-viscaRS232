const LOG_LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }

function formatLog(level, event, fields = {}) {
	const parts = [`${new Date().toISOString()}`, `level=${level.toUpperCase()}`, `event=${event}`]
	for (const [key, value] of Object.entries(fields)) {
		parts.push(`${key}=${String(value).replace(/\s+/g, '_')}`)
	}
	return parts.join(' ')
}

function getLogLevel() {
	return LOG_LEVELS[process.env.LOG_LEVEL?.toLowerCase()] ? process.env.LOG_LEVEL.toLowerCase() : 'info'
}

function log(level, event, fields) {
	if (LOG_LEVELS[level] < LOG_LEVELS[getLogLevel()]) {
		return
	}
	const method = level === 'debug' ? 'log' : level
	console[method](formatLog(level, event, fields))
}

module.exports = { formatLog, log }
