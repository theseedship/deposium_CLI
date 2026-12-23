/**
 * `DEBUG=*` also enables the tracing of the HTTP libraries, which prints the
 * request headers, API key included. Keep DEBUG for the rest.
 */
if (process.env.DEBUG) {
  process.env.DEBUG += ',-follow-redirects,-https-proxy-agent*,-agent-base*';
}

export {};
