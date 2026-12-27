class Metrics {
	constructor() {
		this.counts = new Map()
	}

	increment(name, amount = 1) {
		this.counts.set(name, (this.counts.get(name) ?? 0) + amount)
	}

	snapshot() {
		return Object.fromEntries([...this.counts].sort(([left], [right]) => left.localeCompare(right)))
	}

	reset() {
		this.counts.clear()
	}
}

module.exports = { Metrics }
