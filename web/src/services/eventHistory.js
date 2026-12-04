// Read backwards so an order lookup can stop at its event and merchant history
// can stop after the ten most recent payments. Both range endpoints are inclusive.
export async function recentEvents(processor, filter, firstBlock, lastBlock, limit) {
  const events = [];
  for (let end = lastBlock; end >= firstBlock && events.length < limit;) {
    const start = Math.max(firstBlock, end - 999);
    const page = await processor.queryFilter(filter, start, end);
    events.push(...page.reverse().slice(0, limit - events.length));
    end = start - 1;
  }
  return events; // newest first
}
