// A second writer of one job file, as `pnpm job` is beside the host: adds 1 to task 7's lead answers, n times.
//   node bump-job.ts <state folder> <job id> <n>
import { updateJob } from '../../lib/job-write.ts'

const [state, id, n] = process.argv.slice(2)
const env = { PARADE_STATE: state! }
for (let i = 0; i < Number(n); i++) {
  await updateJob(id!, async (job) => {
    const seen = job.answers[7] ?? 0
    // A turn of the event loop between the read and the write, as a real change (lead's answer) has.
    await new Promise((resolve) => setImmediate(resolve))
    job.answers[7] = seen + 1
  }, env)
}
