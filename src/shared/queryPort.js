// A mapped address must use UDP4 for both sending and reply matching.
// Keep the original identity for cache keys, Favorites and game launches.
function queryHost(host) {
  if (!host.includes(":") || host.includes("%")) return host;
  const canonical = new URL(`http://[${host}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  return mapped.slice(1).flatMap(part => {
    const word = Number.parseInt(part, 16);
    return [word >>> 8, word & 255];
  }).join(".");
}

// GameDig substitutes the UDP port in "connect" when A2S_INFO omits the game port.
function matchesGamePort(state, gamePort, testedPort, configuredPort, mapping = null) {
  const target = Number(gamePort);
  const queried = Number(testedPort);
  const mappedQueryPort = Number(mapping?.queryPort ?? mapping?.port);
  const mappedAdvertised = Number(mapping?.advertisedGamePort);
  const expected =
    Number.isInteger(mappedQueryPort) && mappedQueryPort > 0 && queried === mappedQueryPort &&
    Number.isInteger(mappedAdvertised) && mappedAdvertised > 0
      ? mappedAdvertised
      : target;
  const advertised = state.raw?.gamePort;
  if (Number.isInteger(advertised) && advertised > 0) return advertised === expected;
  const connectPort = Number(state.connect?.match(/:(\d+)$/)?.[1]);
  if (Number.isInteger(connectPort) && connectPort !== queried) return connectPort === expected;
  return queried === target || queried === Number(configuredPort);
}

module.exports = { matchesGamePort, queryHost };
