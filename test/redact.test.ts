// redact(): what a line from a worker's thread may show on the page. Secret-shaped strings become [REDACTED]; prose
// and commit SHAs stay as they are.
import { describe, expect, it } from 'vitest'
import { redact, redactCounted, redactLineCounted } from '../lib/redact.ts'

const R = '[REDACTED]'

describe('redact', () => {
  it.each([
    ['an Anthropic key', 'using sk-ant-api03-AbCdEf_0123456789-xyzXYZ now', `using ${R} now`],
    ['a GitHub token', 'push with ghp_0123456789abcdefABCDEF0123456789abcd done', `push with ${R} done`],
    ['a GitHub fine-grained token', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz0123', R],
    ['a Slack bot token', 'xoxb-1234567890-0987654321-AbCdEfGhIjKl', R],
    ['a Slack user token', 'token xoxp-1234567890-0987654321-AbCdEf here', `token ${R} here`],
    ['an AWS access key', 'aws AKIAIOSFODNN7EXAMPLE in env', `aws ${R} in env`],
    ['a muster token', 'MUSTER_TOKEN was mu1.eyJhIjoxfQ.c2lnbmF0dXJlLWhlcmU and more', `MUSTER_TOKEN was ${R} and more`],
  ])('redacts %s', (_name, text, want) => {
    expect(redact(text)).toBe(want)
  })

  it('redacts a whole PEM block, over many lines', () => {
    const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nQyNTUxOQAAACBzZWNyZXQ=\n-----END OPENSSH PRIVATE KEY-----'
    expect(redact(`key:\n${pem}\nafter`)).toBe(`key:\n${R}\nafter`)
  })

  it('redacts a PEM block cut short, to the end of its key lines', () => {
    expect(redact('-----BEGIN RSA PRIVATE KEY-----\nMIIEow')).toBe(R)
  })

  it('fails closed outside the diff: a BEGIN with no END hides to the end of the text, headers and all', () => {
    const text = 'worker said:\n-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABCDEF\n\nMIIEowIBAAKCAQEA\nconst visible = 1'
    expect(redact(text)).toBe(`worker said:\n${R}`)
    expect(redactCounted(text)).toEqual({ text: `worker said:\n${R}`, hidden: 1 })
  })

  it('fails closed on a CRLF key with no END, every line of it', () => {
    expect(redact('key:\r\n-----BEGIN OPENSSH PRIVATE KEY-----\r\nb3BlbnNzaC1rZXktdjEAAAAA\r\nQyNTUxOQAAACBzZWNyZXQ=\r\n')).toBe(`key:\r\n${R}`)
  })

  it('one line at a time, for the diff: an unclosed BEGIN hides the rest of its own line only', () => {
    expect(redactLineCounted('+a -----BEGIN PRIVATE KEY----- b')).toEqual({ text: `+a ${R}`, hidden: 1 })
    expect(redactLineCounted('+API_KEY=abc')).toEqual({ text: `+API_KEY=${R}`, hidden: 1 })
  })

  it('counts what it hid', () => {
    expect(redactCounted('API_KEY=abc and ghp_abcdefghijklmnop1234 and prose')).toEqual({ text: `API_KEY=${R} and ${R} and prose`, hidden: 2 })
    expect(redactCounted(`API_KEY=${R}`)).toEqual({ text: `API_KEY=${R}`, hidden: 0 })
    expect(redactCounted('nothing here')).toEqual({ text: 'nothing here', hidden: 0 })
  })

  it.each([
    ['API_KEY=abc123', `API_KEY=${R}`],
    ['GITHUB_TOKEN=ghx-whatever more', `GITHUB_TOKEN=${R} more`],
    ['export DB_PASSWORD="hunter two"', `export DB_PASSWORD=${R}`],
    ["SECRET='s3cr3t' and on", `SECRET=${R} and on`],
    ['KEY = spaced', `KEY = ${R}`],
  ])('redacts the value of the assignment %s', (text, want) => {
    expect(redact(text)).toBe(want)
  })

  it('leaves prose alone, words like key and token included', () => {
    const prose = 'The key point: a token of thanks. Secrets stay secret, and the password field is required.'
    expect(redact(prose)).toBe(prose)
  })

  it('leaves commit SHAs alone, short and long', () => {
    const text = 'merged 3f2a9c1 and 0123456789abcdef0123456789abcdef01234567 at base e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    expect(redact(text)).toBe(text)
  })

  it('is the same however many times it runs', () => {
    const once = redact('API_KEY=abc sk-ant-api03-AbCdEf_0123456789 ok')
    expect(redact(once)).toBe(once)
  })

  it('redacts every one in a line, not only the first', () => {
    expect(redact('AKIAIOSFODNN7EXAMPLE and AKIAIOSFODNN7EXAMPLF')).toBe(`${R} and ${R}`)
  })
})

describe('redact, fix round 1', () => {
  it.each([
    ['monkey=banana'],
    ['KEY=\nnext line stays'],
    ['a key point, and a token of thanks'],
    ['keyboard=us and turkey=roast'],
    ['a secret recipe and the password field'],
  ])('leaves %j as it is', (text) => {
    expect(redact(text)).toBe(text)
  })

  it.each([
    ['api_key=abc123', `api_key=${R}`],
    ['cli --password=hunter2', `cli --password=${R}`],
    ['cli --token=abc -p x', `cli --token=${R} -p x`],
    ['cli -token=abc', `cli -token=${R}`],
    ['PGPASSWORD=hunter2', `PGPASSWORD=${R}`],
    ['AWSSECRETKEY=abc123', `AWSSECRETKEY=${R}`],
    ['SLACKTOKEN: abc', `SLACKTOKEN: ${R}`],
    ['MONKEY=banana', `MONKEY=${R}`],
    ['github_token=ghx1y2z3', `github_token=${R}`],
    ['db_password=hunter2', `db_password=${R}`],
    ['client_secret: s3cr3t', `client_secret: ${R}`],
    ['apiKey=abc123', `apiKey=${R}`],
    ['githubApiToken: abc', `githubApiToken: ${R}`],
    ['MY_API_KEY=abc', `MY_API_KEY=${R}`],
    ['apikey=abc passwd=xyz', `apikey=${R} passwd=${R}`],
    ['password=hunter2', `password=${R}`],
    ['DB_PASSWORD: hunter2', `DB_PASSWORD: ${R}`],
    ['token: abc123def', `token: ${R}`],
    ['SECRET="a \\"quoted\\" one" after', `SECRET=${R} after`],
    ['{"TOKEN": "x1y2z3", "name": "ok"}', `{"TOKEN": ${R}, "name": "ok"}`],
    ['Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc', `Authorization: Bearer ${R}`],
    ['git clone https://ada:s3cretpass@github.com/x/y.git', `git clone https://ada:${R}@github.com/x/y.git`],
    // Whatever comes before ://, however long: the password is the part between the last : and the @.
    [`${'x'.repeat(40)}://ada:s3cretpass@host/y`, `${'x'.repeat(40)}://ada:${R}@host/y`],
    ['see(postgres://ada:pw@db/x)', `see(postgres://ada:${R}@db/x)`],
    ['gho_0123456789abcdefABCDEF0123456789abcd and ghs_0123456789abcdefABCDEF01', `${R} and ${R}`],
    ['session ASIAIOSFODNN7EXAMPLE here', `session ${R} here`],
  ])('redacts %j', (text, want) => {
    expect(redact(text)).toBe(want)
    expect(redact(want)).toBe(want)
  })
})

describe('redact, on large input', () => {
  it.each([
    ['a'.repeat(200_000)],
    ['A_'.repeat(100_000)],
    ['a-'.repeat(100_000)],
    ['a-'.repeat(100_000) + 'key'],
    ['a-'.repeat(50_000)],
    ['a.'.repeat(50_000)],
    ['a+'.repeat(50_000)],
    ['a.'.repeat(50_000) + '://u:p@h'],
    ['-'.repeat(200_000) + 'password'],
    ['PASSWORD'.repeat(25_000)],
    ['x_'.repeat(100_000) + 'key'],
    ['"' + 'a\\'.repeat(66_000)],
  ])('stays fast on 200 KB of adversarial text (%#)', (text) => {
    const start = performance.now()
    redact(text)
    expect(performance.now() - start).toBeLessThan(200)
  })
})
