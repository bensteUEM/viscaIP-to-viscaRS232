const assert = require('node:assert/strict')
const test = require('node:test')

const { CameraStateCache, createCameraRefreshInquiries } = require('../lib/camera-state')

test('builds the controller-relevant VISCA status inquiries for the selected camera', () => {
	assert.deepEqual(
		createCameraRefreshInquiries(4).map((message) => message.toString('hex')),
		[
			'84090612ff',
			'84090447ff',
			'84090438ff',
			'84090448ff',
			'84090439ff',
			'8409044aff',
			'8409044bff',
			'8409044cff',
			'8409044dff',
			'8409043eff',
			'8409044eff',
			'84090433ff',
			'84090435ff',
			'84090443ff',
			'84090444ff',
		]
	)
})

test('rejects camera IDs outside the serial VISCA range', () => {
	assert.throws(() => createCameraRefreshInquiries(0), /Camera ID/)
	assert.throws(() => createCameraRefreshInquiries(8), /Camera ID/)
})

test('caches a copy of the status response by exact camera inquiry', () => {
	const cache = new CameraStateCache()
	const inquiry = Buffer.from('84090443ff', 'hex')
	const response = Buffer.from('a0500003ff', 'hex')

	cache.set(inquiry, response)
	response[0] = 0x90

	assert.equal(cache.get(inquiry).toString('hex'), 'a0500003ff')
	assert.equal(cache.get(Buffer.from('85090443ff', 'hex')), null)
})
