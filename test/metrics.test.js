const assert = require('node:assert/strict')
const test = require('node:test')

const { Metrics } = require('../lib/metrics')

test('snapshots and resets operational counters', () => {
	const metrics = new Metrics()

	metrics.increment('serial.rx')
	metrics.increment('serial.rx')
	metrics.increment('router.unmatched')

	assert.deepEqual(metrics.snapshot(), {
		'router.unmatched': 1,
		'serial.rx': 2,
	})

	metrics.reset()
	assert.deepEqual(metrics.snapshot(), {})
})
