import { useEffect, useMemo } from 'react'
import useStore from '../store'

function formatWhen(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function prettyJobType(type) {
  return String(type || '').replaceAll('_', ' ')
}

export default function JobQueuePanel({ onClose = null }) {
  const {
    jobs, selectedJobId, selectJob, loadJobs, retryJob, showToast, jumpToPaper,
  } = useStore()

  useEffect(() => {
    loadJobs().catch(() => {})
  }, [loadJobs])

  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedJobId) ?? jobs[0] ?? null,
    [jobs, selectedJobId]
  )

  return (
    <div className="job-queue-shell">
      <div className="job-queue-list">
        {jobs.length === 0 && <div className="job-queue-empty">No jobs yet.</div>}
        {jobs.map((job) => (
          <button
            key={job.id}
            className={`job-queue-row${selectedJob?.id === job.id ? ' active' : ''}`}
            onClick={() => selectJob(job.id)}
          >
            <div className="job-queue-row-top">
              <span className={`job-status ${job.status}`}>{job.status}</span>
              <span className="job-queue-id">#{job.id}</span>
            </div>
            <div className="job-queue-label">{job.label}</div>
            <div className="job-queue-meta">
              {prettyJobType(job.job_type)} · updated {formatWhen(job.updated_at)}
            </div>
          </button>
        ))}
      </div>

      <div className="job-queue-detail">
        {!selectedJob && <div className="job-queue-empty">Select a job to inspect it.</div>}
        {selectedJob && (
          <>
            <div className="job-queue-detail-head">
              <div>
                <div className="job-queue-detail-title">{selectedJob.label}</div>
                <div className="job-queue-detail-meta">
                  #{selectedJob.id} · {prettyJobType(selectedJob.job_type)} · attempt {selectedJob.attempt_count}/{selectedJob.max_attempts}
                </div>
              </div>
              <div className={`job-status large ${selectedJob.status}`}>{selectedJob.status}</div>
            </div>

            <div className="job-queue-kv">
              <span>Created</span><span>{formatWhen(selectedJob.created_at)}</span>
              <span>Available</span><span>{formatWhen(selectedJob.available_at)}</span>
              <span>Started</span><span>{formatWhen(selectedJob.started_at)}</span>
              <span>Completed</span><span>{formatWhen(selectedJob.completed_at)}</span>
            </div>

            {selectedJob.error && (
              <div className="job-queue-error">{selectedJob.error}</div>
            )}

            {!!selectedJob.attempt_history?.length && (
              <div className="job-queue-section">
                <div className="job-queue-section-title">Attempt History</div>
                <div className="job-attempt-list">
                  {[...selectedJob.attempt_history].slice().reverse().map((attempt, index) => (
                    <div key={`${selectedJob.id}-${attempt.attempt || index}-${attempt.finished_at || index}`} className="job-attempt-card">
                      <div className="job-queue-row-top">
                        <span className={`job-status ${attempt.status || 'failed'}`}>{attempt.status || 'failed'}</span>
                        <span className="job-queue-id">attempt {attempt.attempt ?? '—'}</span>
                      </div>
                      <div className="job-queue-meta">
                        started {formatWhen(attempt.started_at)} · finished {formatWhen(attempt.finished_at)}
                      </div>
                      {attempt.error && <div className="job-queue-error">{attempt.error}</div>}
                      <pre>{JSON.stringify(attempt.result ?? {}, null, 2)}</pre>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="job-queue-section">
              <div className="job-queue-section-title">Payload</div>
              <pre>{JSON.stringify(selectedJob.payload ?? {}, null, 2)}</pre>
            </div>

            <div className="job-queue-section">
              <div className="job-queue-section-title">Result</div>
              <pre>{JSON.stringify(selectedJob.result ?? {}, null, 2)}</pre>
            </div>

            <div className="modal-actions">
              {selectedJob.result?.paper_id && (
                <button
                  className="btn-secondary"
                  onClick={async () => {
                    await jumpToPaper(selectedJob.result.paper_id, {
                      preferredCollectionId: selectedJob.result?.collection_ids?.[0] ?? selectedJob.payload?.collection_ids?.[0] ?? null,
                    })
                    onClose?.()
                  }}
                >
                  Jump to Paper
                </button>
              )}
              {selectedJob.status === 'failed' && (
                <button
                  className="btn-primary"
                  onClick={async () => {
                    try {
                      await retryJob(selectedJob.id)
                      showToast('Job requeued.')
                    } catch (error) {
                      showToast(error.message, true)
                    }
                  }}
                >
                  Retry
                </button>
              )}
              <button
                className="btn-secondary"
                onClick={async () => {
                  try {
                    await retryJob(selectedJob.id, true)
                    showToast('Fresh job queued.')
                  } catch (error) {
                    showToast(error.message, true)
                  }
                }}
              >
                Force Retry
              </button>
              {onClose && <button className="btn-secondary" onClick={onClose}>Close</button>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
