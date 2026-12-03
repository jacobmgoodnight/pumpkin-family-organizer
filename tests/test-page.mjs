// Browser tests inject inline driver and fixture scripts into the real pages.
// The pages' Content-Security-Policy forbids inline scripts, so tests relax only
// that one directive; every other CSP directive stays in force during tests.
// tests/csp-browser.test.mjs exercises the unmodified policy.
export function allowTestDrivers(html){
 const relaxed=html.replace(/(script-src 'self')/,"$1 'unsafe-inline'");
 if(relaxed===html&&/Content-Security-Policy/.test(html))throw Error('Page CSP changed; update tests/test-page.mjs');
 return relaxed;
}
