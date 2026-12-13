// Runs a student's program against the question's test cases.
//
// Browser -> this function -> cloud runner (api.onlinecompiler.io).
// The API key never leaves the server, and only verified results are written
// to public.code_runs, which fn_submit_exam uses for the score.
//
// Deploy:
//   supabase secrets set ONLINECOMPILER_API_KEY=your-key
//   supabase functions deploy run-code
//
// Body: { student_exam_id, question_id, source, mode: "run" | "sample" | "grade", stdin? }
//   run    -> runs the code once with the student's own stdin, saves nothing
//   sample -> checks every test, hides hidden details, saves nothing
//   grade  -> runs every test (samples + hidden), stores the verdict in code_runs
import { createClient } from 'npm:@supabase/supabase-js@^2.45.0'

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const runnerKey = Deno.env.get('ONLINECOMPILER_API_KEY') ?? ''
// Same secret auth-login signs the app token with.
const jwtSecret = Deno.env.get('JWT_SECRET') ?? Deno.env.get('SUPABASE_JWT_SECRET') ?? ''

const RUNNER_URL = 'https://api.onlinecompiler.io/api/run-tests/'

// Cloud compiler id per app language.
const COMPILERS: Record<string, string> = {
  python: 'python-3.14',
  java: 'openjdk-25',
  cpp: 'g++-15',
  c: 'gcc-15',
  javascript: 'nodejs-24',
}

const MAX_SOURCE = 100_000
const MAX_STDIN = 20_000
const MAX_TESTS = 20

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const encoder = new TextEncoder()

function fromBase64url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * Checks the app JWT (HS256, signed by auth-login with the project JWT secret).
 * The users live in public.users, not in Supabase Auth, so auth.getUser() cannot
 * verify them. Returns the user id, or null when the token is not valid.
 */
async function verifyAppToken(token: string): Promise<string | null> {
  if (!jwtSecret) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null

  const [headerB64, payloadB64, signatureB64] = parts
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(jwtSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const expected = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${headerB64}.${payloadB64}`)),
  )
  const given = fromBase64url(signatureB64)
  if (given.length !== expected.length) return null
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ given[i]
  if (diff !== 0) return null

  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(payloadB64))) as {
      sub?: string
      exp?: number
    }
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) return null
    if (typeof payload.sub !== 'string' || !payload.sub) return null
    return payload.sub
  } catch {
    return null
  }
}

interface RunnerTest {
  verdict?: string
  status?: string
  hidden?: boolean
  output?: string
  error?: string
  time?: string
}

interface RunnerResult {
  verdict?: string
  passed?: number
  total?: number
  tests?: RunnerTest[]
}

/** Calls the cloud runner once and parses its answer. */
async function callRunner(
  compiler: string,
  code: string,
  tests: { input: string; expected_output: string; hidden: boolean }[],
): Promise<{ runner?: RunnerResult; error?: string; status?: number }> {
  const response = await fetch(RUNNER_URL, {
    method: 'POST',
    headers: {
      Authorization: runnerKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ compiler, code, tests }),
  })

  const text = await response.text()
  if (!response.ok) {
    console.error('run-code: runner error', response.status, text.slice(0, 500))
    return { error: 'The code runner is busy or unavailable. Try again in a moment.', status: 502 }
  }
  try {
    return { runner: JSON.parse(text) as RunnerResult }
  } catch {
    return { error: 'The code runner returned an unexpected answer.', status: 502 }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ message: 'Method not allowed' }, 405)

  try {
    if (!supabaseUrl || !serviceKey || !jwtSecret) {
      return json({ message: 'Server misconfiguration: Supabase environment missing.' }, 500)
    }
    if (!runnerKey) {
      return json({ message: 'Code runner is not configured yet (missing ONLINECOMPILER_API_KEY).' }, 503)
    }

    // Identify the caller from their app JWT.
    const authHeader = req.headers.get('Authorization') ?? ''
    const token = authHeader.replace(/^Bearer\s+/i, '')
    if (!token) return json({ message: 'Sign in again.' }, 401)

    const userId = await verifyAppToken(token)
    if (!userId) return json({ message: 'Sign in again.' }, 401)

    const body = await req.json().catch(() => ({}))
    const studentExamId = String(body.student_exam_id ?? '')
    const questionId = String(body.question_id ?? '')
    const source = typeof body.source === 'string' ? body.source : ''
    const stdin = typeof body.stdin === 'string' ? body.stdin : ''
    const mode = body.mode === 'sample' ? 'sample' : body.mode === 'run' ? 'run' : 'grade'

    if (!studentExamId || !questionId || !source.trim()) {
      return json({ message: 'Code is empty.' }, 400)
    }
    if (source.length > MAX_SOURCE) {
      return json({ message: 'Code is too long.' }, 413)
    }
    if (stdin.length > MAX_STDIN) {
      return json({ message: 'The custom input is too long.' }, 413)
    }

    const admin = createClient(supabaseUrl, serviceKey)

    const { data: attempt } = await admin
      .from('student_exams')
      .select('id, student_user_id, status')
      .eq('id', studentExamId)
      .maybeSingle()

    if (!attempt || attempt.student_user_id !== userId) {
      return json({ message: 'Attempt not found.' }, 403)
    }
    if (attempt.status !== 'in_progress' && attempt.status !== 'time_up') {
      return json({ message: 'This attempt is already submitted.' }, 409)
    }

    const { data: question } = await admin
      .from('questions')
      .select('id, question_type, points, programming_language')
      .eq('id', questionId)
      .maybeSingle()

    if (!question || question.question_type !== 'programming') {
      return json({ message: 'Not a programming question.' }, 400)
    }

    const language = String(question.programming_language ?? '')
    const compiler = COMPILERS[language]
    if (!compiler) {
      return json({ message: `Language "${language}" is not supported.` }, 400)
    }

    // mode "run": one execution with the student's own stdin. No test cases,
    // no score, nothing stored.
    if (mode === 'run') {
      const run = await callRunner(compiler, source, [
        { input: stdin, expected_output: '', hidden: false },
      ])
      if (!run.runner) return json({ message: run.error }, run.status ?? 502)

      const first = run.runner.tests?.[0]
      return json({
        mode,
        language,
        verdict: first?.verdict ?? run.runner.verdict ?? 'unknown',
        passed: 0,
        total: 0,
        earned: 0,
        points: Number(question.points ?? 0),
        tests: [
          {
            hidden: false,
            verdict: first?.verdict ?? 'unknown',
            status: first?.status ?? null,
            output: first?.output ?? '',
            error: first?.error ?? '',
            time: first?.time ?? null,
            expected_output: null,
            stdin,
          },
        ],
      })
    }

    const { data: testRows, error: testError } = await admin
      .from('question_test_cases')
      .select('stdin, expected_output, is_sample, position')
      .eq('question_id', questionId)
      .order('position', { ascending: true })

    if (testError) return json({ message: 'Could not load test cases.' }, 500)

    // Both 'sample' (check) and 'grade' run every test case. Only the details
    // differ: hidden tests keep their verdict but never their output.
    const tests = (testRows ?? []).slice(0, MAX_TESTS)

    if (tests.length === 0) {
      return json({ message: 'No tests configured for this question.' }, 400)
    }

    const run = await callRunner(
      compiler,
      source,
      tests.map((t) => ({
        input: t.stdin ?? '',
        expected_output: t.expected_output ?? '',
        hidden: !t.is_sample,
      })),
    )
    if (!run.runner) return json({ message: run.error }, run.status ?? 502)
    const runner = run.runner

    const passed = Number(runner.passed ?? 0)
    const total = Number(runner.total ?? tests.length)
    const points = Number(question.points ?? 0)
    const earned = total > 0 ? Math.round(((points * passed) / total) * 100) / 100 : 0

    // Hidden tests are decided here, never from the runner's echo, so their
    // expected output and program output can never reach the browser.
    const detail = (runner.tests ?? []).map((t, i) => {
      const test = tests[i]
      const isHidden = test ? !test.is_sample : Boolean(t.hidden)
      return {
        hidden: isHidden,
        verdict: t.verdict ?? 'unknown',
        status: t.status ?? null,
        time: t.time ?? null,
        output: isHidden ? null : (t.output ?? ''),
        error: isHidden ? null : (t.error ?? ''),
        expected_output: isHidden ? null : (test?.expected_output ?? ''),
        stdin: isHidden ? null : (test?.stdin ?? ''),
      }
    })

    if (mode === 'grade') {
      const { error: insertError } = await admin.from('code_runs').insert({
        student_exam_id: studentExamId,
        question_id: questionId,
        student_user_id: userId,
        language,
        passed,
        total,
        earned,
        verdict: runner.verdict ?? null,
        results: detail,
      })
      if (insertError) {
        console.error('run-code: could not store the run', insertError.message)
        return json({ message: 'Could not record the result. Try again.' }, 500)
      }
    }

    return json({
      mode,
      language,
      verdict: runner.verdict ?? 'unknown',
      passed,
      total,
      earned,
      points,
      tests: detail,
    })
  } catch (err) {
    console.error('run-code error', err)
    return json({ message: 'Unexpected error.' }, 500)
  }
})
