// Remote Compass - Frontend Application
// Katlyn Brown's private job search tracker

dayjs.extend(window.dayjs_plugin_relativeTime);

// ============================================================
// STATE
// ============================================================
const state = {
  currentPage: 'dashboard',
  jobs: [],
  total: 0,
  offset: 0,
  limit: 20,
  settings: null,
  sources: [],
  pipeline: {},
  isRunning: false,
  debounceTimer: null,
};

// ============================================================
// NAVIGATION
// ============================================================
function showPage(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-link').forEach(n => n.classList.remove('active'));

  document.getElementById(`page-${page}`)?.classList.add('active');
  document.getElementById(`nav-${page}`)?.classList.add('active');
  state.currentPage = page;

  if (page === 'dashboard') loadJobs();
  if (page === 'pipeline') loadPipeline();
  if (page === 'sources') loadSources();
  if (page === 'settings') loadSettings();
  return false;
}

// ============================================================
// DASHBOARD - JOBS
// ============================================================
async function loadJobs(resetOffset = true) {
  if (resetOffset) state.offset = 0;

  const q = document.getElementById('search-input')?.value || '';
  const salary = document.getElementById('filter-salary')?.value || '';
  const travel = document.getElementById('filter-travel')?.value || '';
  const since = document.getElementById('filter-since')?.value || '168';
  const sort = document.getElementById('filter-sort')?.value || 'match_score';

  const params = new URLSearchParams({
    passes: '1',
    sort,
    limit: state.limit,
    offset: state.offset,
    since_hours: since,
  });
  if (q) params.set('q', q);
  if (salary) params.set('salary_listed', salary);
  if (travel) params.set('travel_listed', travel);

  const container = document.getElementById('jobs-container');
  if (state.offset === 0) container.innerHTML = renderSkeletons(3);

  try {
    const [jobsRes, statsRes] = await Promise.all([
      api(`/api/jobs?${params}`),
      api('/api/jobs/stats/summary'),
    ]);

    state.jobs = jobsRes.data || [];
    state.total = jobsRes.total || 0;

    // Update stats
    if (statsRes.data?.stats) {
      const s = statsRes.data.stats;
      setText('stat-today', s.today_count ?? 0);
      setText('stat-saved', s.saved_count ?? 0);
      setText('stat-applied', s.applied_count ?? 0);
      setText('stat-interview', s.interview_count ?? 0);
    }

    // Update last run
    if (statsRes.data?.lastRun) {
      const r = statsRes.data.lastRun;
      const el = document.getElementById('last-run-info');
      if (el) el.textContent = r.completed_at ? `Last run: ${dayjs(r.completed_at).fromNow()}` : '';
    }

    // Badge
    setText('job-count-badge', `${state.total} job${state.total !== 1 ? 's' : ''}`);

    if (state.jobs.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <i class="fas fa-search-minus text-gray-300"></i>
          <p class="text-lg font-semibold text-gray-400 mt-3">No matching jobs found yet</p>
          <p class="text-sm text-gray-400 mt-1 max-w-md mx-auto">Instructional Design is a niche field — it's normal to have 0-5 matches per day. The app checks multiple job boards for remote ID/L&D roles. Try expanding the time filter to "All time" or run a fresh search.</p>
          <div class="flex gap-3 justify-center mt-4">
            <button onclick="document.getElementById('filter-since').value='all';loadJobs()" class="bg-gray-200 text-gray-700 text-sm px-5 py-2.5 rounded-lg hover:bg-gray-300">
              <i class="fas fa-calendar mr-2"></i>Show All Time
            </button>
            <button onclick="triggerRun()" class="bg-indigo-600 text-white text-sm px-5 py-2.5 rounded-lg hover:bg-indigo-700">
              <i class="fas fa-play mr-2"></i>Run Job Search
            </button>
          </div>
        </div>`;
    } else {
      container.innerHTML = state.jobs.map(renderJobCard).join('');
    }

    renderPagination();
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><i class="fas fa-exclamation-triangle text-red-300"></i><p class="mt-3 text-red-400">Error loading jobs: ${e.message}</p></div>`;
  }
}

function renderJobCard(job) {
  const score = job.match_score || 0;
  const scoreClass = score >= 70 ? 'score-high' : score >= 40 ? 'score-med' : 'score-low';
  const postedAgo = job.posted_at ? dayjs(job.posted_at).fromNow() : 'Unknown date';
  const reasons = tryParseJSON(job.match_reasons, []);

  const salaryHtml = job.salary_listed
    ? `<span class="salary-listed"><i class="fas fa-dollar-sign mr-1"></i>${formatSalary(job.salary_min, job.salary_max, job.salary_text)}</span>`
    : `<span class="salary-unlisted"><i class="fas fa-question-circle mr-1"></i>Salary not listed</span>`;

  const travelHtml = job.travel_listed
    ? `<span class="travel-ok"><i class="fas fa-plane mr-1"></i>${job.travel_percent === 0 ? 'No travel' : `${job.travel_percent}% travel`}</span>`
    : `<span class="travel-unlisted"><i class="fas fa-question-circle mr-1"></i>Travel not listed</span>`;

  const topReasons = reasons.slice(0, 3).join(' • ');

  return `
    <div class="job-card bg-white rounded-xl border border-gray-100 p-5 mb-3 shadow-sm" id="job-${job.id}">
      <div class="flex items-start gap-4">
        <!-- Score -->
        <div class="score-badge ${scoreClass} flex-shrink-0">${score}</div>

        <!-- Main Content -->
        <div class="flex-1 min-w-0">
          <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div>
              <h3 class="font-semibold text-gray-900 text-base leading-tight">${esc(job.title)}</h3>
              <div class="flex items-center gap-2 mt-1 flex-wrap">
                <span class="text-sm font-medium text-indigo-700">${esc(job.company)}</span>
                <span class="text-gray-300">•</span>
                <span class="text-xs text-gray-400 flex items-center gap-1"><i class="fas fa-wifi text-green-500"></i> Remote</span>
                <span class="text-gray-300">•</span>
                <span class="text-xs text-gray-400">${postedAgo}</span>
                ${job.source_name ? `<span class="text-gray-300">•</span><span class="text-xs text-gray-400">${esc(job.source_name)}</span>` : ''}
              </div>
            </div>
            <div class="flex items-center gap-2 flex-shrink-0">
              <span class="status-badge status-${job.status}">${formatStatus(job.status)}</span>
            </div>
          </div>

          <!-- Salary + Travel -->
          <div class="flex flex-wrap gap-4 mt-2 text-sm">
            ${salaryHtml}
            ${travelHtml}
          </div>

          <!-- Why matched (collapsed) -->
          ${topReasons ? `
          <div class="mt-2">
            <button onclick="toggleReasons(${job.id})" class="text-xs text-indigo-600 hover:text-indigo-800 font-medium flex items-center gap-1">
              <i class="fas fa-chevron-right text-xs transition-transform" id="chevron-${job.id}"></i>
              Why it matched
            </button>
            <div id="reasons-${job.id}" class="hidden mt-2 bg-indigo-50 rounded-lg p-3">
              <ul class="match-reasons space-y-1">
                ${reasons.map(r => `<li class="flex items-start gap-2"><span class="text-xs text-indigo-600 mt-0.5">›</span><span class="text-xs text-gray-700">${esc(r)}</span></li>`).join('')}
              </ul>
            </div>
          </div>` : ''}
        </div>
      </div>

      <!-- Action Buttons -->
      <div class="flex flex-wrap gap-2 mt-4 pt-3 border-t border-gray-50">
        <a href="${esc(job.url)}" target="_blank" class="text-xs px-3 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 font-medium flex items-center gap-1">
          <i class="fas fa-external-link-alt"></i> View Job
        </a>
        ${renderStatusButtons(job)}
        <button onclick="openJobModal(${job.id})" class="text-xs px-3 py-1.5 bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100 font-medium flex items-center gap-1">
          <i class="fas fa-sticky-note"></i> Notes
        </button>
      </div>
    </div>`;
}

function renderStatusButtons(job) {
  const allStatuses = ['saved', 'applied', 'interview', 'offer', 'rejected', 'not_interested'];
  const labels = { saved: '🔖 Save', applied: '✉️ Applied', interview: '🎯 Interview', offer: '🎉 Offer', rejected: '✗ Reject', not_interested: '👎 Skip' };
  const colors = { saved: 'purple', applied: 'yellow', interview: 'green', offer: 'emerald', rejected: 'red', not_interested: 'gray' };

  return allStatuses
    .filter(s => s !== job.status)
    .slice(0, 3)
    .map(s => {
      const c = colors[s];
      return `<button onclick="updateJobStatus(${job.id}, '${s}')" class="text-xs px-3 py-1.5 bg-${c}-50 text-${c}-700 rounded-lg hover:bg-${c}-100 font-medium">${labels[s]}</button>`;
    }).join('');
}

function toggleReasons(jobId) {
  const el = document.getElementById(`reasons-${jobId}`);
  const chevron = document.getElementById(`chevron-${jobId}`);
  el?.classList.toggle('hidden');
  chevron?.classList.toggle('rotate-90');
}

function debounceLoadJobs() {
  clearTimeout(state.debounceTimer);
  state.debounceTimer = setTimeout(() => loadJobs(), 300);
}

// ============================================================
// JOB ACTIONS
// ============================================================
async function updateJobStatus(jobId, status) {
  try {
    await api(`/api/jobs/${jobId}/status`, 'PATCH', { status });
    showToast(`Status updated: ${formatStatus(status)}`, 'success');
    if (state.currentPage === 'dashboard') loadJobs(false);
    if (state.currentPage === 'pipeline') loadPipeline();
  } catch (e) {
    showToast('Failed to update status', 'error');
  }
}

async function openJobModal(jobId) {
  const job = await api(`/api/jobs/${jobId}`);
  if (!job.data) return;
  const j = job.data;
  const reasons = tryParseJSON(j.match_reasons, []);
  const tags = tryParseJSON(j.tags, []);

  const html = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal p-6">
        <div class="flex items-start justify-between mb-4">
          <div>
            <h2 class="text-lg font-bold text-gray-900">${esc(j.title)}</h2>
            <p class="text-indigo-600 font-medium text-sm">${esc(j.company)}</p>
          </div>
          <button onclick="closeModal()" class="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>

        <div class="grid grid-cols-2 gap-3 mb-4">
          <div class="bg-gray-50 rounded-lg p-3">
            <div class="text-xs text-gray-500">Match Score</div>
            <div class="font-bold text-indigo-600 text-xl">${j.match_score}/100</div>
          </div>
          <div class="bg-gray-50 rounded-lg p-3">
            <div class="text-xs text-gray-500">Status</div>
            <div><span class="status-badge status-${j.status}">${formatStatus(j.status)}</span></div>
          </div>
          <div class="bg-gray-50 rounded-lg p-3">
            <div class="text-xs text-gray-500">Salary</div>
            <div class="text-sm font-medium">${j.salary_listed ? formatSalary(j.salary_min, j.salary_max, j.salary_text) : '<span class="salary-unlisted">Not listed</span>'}</div>
          </div>
          <div class="bg-gray-50 rounded-lg p-3">
            <div class="text-xs text-gray-500">Travel</div>
            <div class="text-sm">${j.travel_listed ? (j.travel_percent === 0 ? 'No travel' : `${j.travel_percent}%`) : '<span class="travel-unlisted">Not listed</span>'}</div>
          </div>
        </div>

        ${reasons.length ? `
        <div class="mb-4">
          <div class="text-xs font-semibold text-gray-500 uppercase mb-2">Why It Matched</div>
          <ul class="space-y-1">
            ${reasons.map(r => `<li class="flex gap-2 text-sm text-gray-700"><span class="text-indigo-400">›</span>${esc(r)}</li>`).join('')}
          </ul>
        </div>` : ''}

        <div class="mb-4">
          <label class="text-xs font-semibold text-gray-500 uppercase block mb-1">Notes</label>
          <textarea id="modal-notes" rows="3" class="w-full text-sm border border-gray-200 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-indigo-300" placeholder="Add your notes...">${esc(j.notes || '')}</textarea>
        </div>

        <div class="mb-4">
          <label class="text-xs font-semibold text-gray-500 uppercase block mb-1">Reminder Date</label>
          <input type="datetime-local" id="modal-reminder" value="${j.reminder_at ? j.reminder_at.slice(0,16) : ''}" class="text-sm border border-gray-200 rounded-lg p-2 focus:outline-none focus:ring-2 focus:ring-indigo-300">
        </div>

        <div class="mb-6">
          <div class="text-xs font-semibold text-gray-500 uppercase mb-2">Change Status</div>
          <div class="flex flex-wrap gap-2">
            ${['saved','applied','interview','offer','rejected','not_interested'].map(s => `
              <button onclick="updateJobStatus(${j.id}, '${s}'); closeModal();" class="text-xs px-3 py-1.5 rounded-lg font-medium ${s === j.status ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}">
                ${formatStatus(s)}
              </button>`).join('')}
          </div>
        </div>

        <div class="flex gap-2">
          <a href="${esc(j.url)}" target="_blank" class="flex-1 text-center text-sm bg-indigo-600 text-white py-2.5 rounded-lg hover:bg-indigo-700 font-medium">
            <i class="fas fa-external-link-alt mr-2"></i>View Original Job
          </a>
          <button onclick="saveJobNotes(${j.id})" class="flex-1 text-sm bg-gray-100 text-gray-700 py-2.5 rounded-lg hover:bg-gray-200 font-medium">
            Save Notes
          </button>
        </div>
      </div>
    </div>`;

  document.getElementById('modal-container').innerHTML = html;
}

async function saveJobNotes(jobId) {
  const notes = document.getElementById('modal-notes')?.value;
  const reminder = document.getElementById('modal-reminder')?.value;
  await api(`/api/jobs/${jobId}`, 'PATCH', {
    notes,
    reminder_at: reminder || null,
  });
  showToast('Notes saved!', 'success');
  closeModal();
  if (state.currentPage === 'dashboard') loadJobs(false);
}

function closeModal() {
  document.getElementById('modal-container').innerHTML = '';
}

// ============================================================
// PIPELINE
// ============================================================
async function loadPipeline() {
  const container = document.getElementById('pipeline-container');
  container.innerHTML = `<div class="empty-state"><div class="spinner mx-auto"></div><p class="mt-3">Loading pipeline...</p></div>`;

  try {
    const res = await api('/api/pipeline');
    state.pipeline = res.data || {};

    const columns = [
      { key: 'saved', label: 'Saved', icon: 'fas fa-bookmark', color: 'purple' },
      { key: 'applied', label: 'Applied', icon: 'fas fa-paper-plane', color: 'yellow' },
      { key: 'interview', label: 'Interview', icon: 'fas fa-comments', color: 'blue' },
      { key: 'offer', label: 'Offer', icon: 'fas fa-trophy', color: 'green' },
      { key: 'rejected', label: 'Rejected', icon: 'fas fa-times-circle', color: 'red' },
    ];

    const totalInPipeline = columns.reduce((sum, c) => sum + (state.pipeline[c.key]?.length || 0), 0);
    const badge = document.getElementById('pipeline-badge');
    if (badge) { badge.textContent = totalInPipeline; badge.classList.toggle('hidden', totalInPipeline === 0); }

    container.innerHTML = `
      <div class="overflow-x-auto pb-4">
        <div class="flex gap-4" style="min-width: max-content;">
          ${columns.map(col => renderPipelineColumn(col, state.pipeline[col.key] || [])).join('')}
        </div>
      </div>`;
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><p class="text-red-400">Error: ${e.message}</p></div>`;
  }
}

function renderPipelineColumn(col, jobs) {
  const colorMap = {
    purple: { bg: 'bg-purple-50', text: 'text-purple-700', header: 'bg-purple-100' },
    yellow: { bg: 'bg-yellow-50', text: 'text-yellow-700', header: 'bg-yellow-100' },
    blue: { bg: 'bg-blue-50', text: 'text-blue-700', header: 'bg-blue-100' },
    green: { bg: 'bg-green-50', text: 'text-green-700', header: 'bg-green-100' },
    red: { bg: 'bg-red-50', text: 'text-red-700', header: 'bg-red-100' },
  };
  const c = colorMap[col.color] || colorMap.blue;

  return `
    <div class="pipeline-col rounded-xl border border-gray-100 bg-white shadow-sm" style="width: 280px;">
      <div class="${c.header} rounded-t-xl px-4 py-3 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <i class="${col.icon} ${c.text}"></i>
          <span class="font-semibold text-gray-800 text-sm">${col.label}</span>
        </div>
        <span class="${c.text} text-xs font-bold bg-white px-2 py-0.5 rounded-full">${jobs.length}</span>
      </div>
      <div class="p-3 space-y-2">
        ${jobs.length === 0
          ? `<div class="text-center py-8 text-gray-300 text-sm"><i class="fas fa-inbox mb-2 block text-2xl"></i>Empty</div>`
          : jobs.map(j => renderPipelineCard(j)).join('')}
      </div>
    </div>`;
}

function renderPipelineCard(job) {
  const postedAgo = job.posted_at ? dayjs(job.posted_at).fromNow() : '';
  const updatedAgo = job.updated_at ? dayjs(job.updated_at).fromNow() : '';

  return `
    <div class="bg-gray-50 rounded-lg p-3 cursor-pointer hover:bg-indigo-50 transition-all border border-transparent hover:border-indigo-200" onclick="openJobModal(${job.id})">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="font-medium text-gray-900 text-sm truncate">${esc(job.title)}</div>
          <div class="text-indigo-600 text-xs font-medium mt-0.5">${esc(job.company)}</div>
        </div>
        <div class="score-badge ${job.match_score >= 70 ? 'score-high' : job.match_score >= 40 ? 'score-med' : 'score-low'}" style="width:32px;height:32px;font-size:11px;flex-shrink:0">${job.match_score}</div>
      </div>
      <div class="flex items-center justify-between mt-2 text-xs text-gray-400">
        <span>${job.salary_listed ? formatSalary(job.salary_min, null, job.salary_text) : '<span class="salary-unlisted">No salary</span>'}</span>
        <span>Updated ${updatedAgo}</span>
      </div>
      ${job.notes ? `<div class="mt-2 text-xs text-gray-500 italic truncate">"${esc(job.notes)}"</div>` : ''}
      <div class="flex gap-1 mt-2">
        ${['applied','interview','offer','rejected'].filter(s => s !== job.status).slice(0,2).map(s =>
          `<button onclick="event.stopPropagation();updateJobStatus(${job.id},'${s}')" class="text-xs px-2 py-1 bg-white rounded border border-gray-200 text-gray-600 hover:bg-gray-100">${formatStatus(s)}</button>`
        ).join('')}
      </div>
    </div>`;
}

// ============================================================
// SOURCES
// ============================================================
async function loadSources() {
  const container = document.getElementById('sources-container');
  try {
    const res = await api('/api/settings/sources');
    state.sources = res.data || [];

    if (state.sources.length === 0) {
      container.innerHTML = `<div class="empty-state"><i class="fas fa-rss text-gray-300"></i><p class="mt-3">No sources configured</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="bg-white rounded-xl border border-gray-100 overflow-hidden shadow-sm">
        <table class="w-full text-sm">
          <thead>
            <tr class="bg-gray-50 border-b border-gray-100">
              <th class="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Source</th>
              <th class="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase desktop-only">Type</th>
              <th class="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase desktop-only">Last Fetched</th>
              <th class="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase desktop-only">Stats</th>
              <th class="text-center px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Enabled</th>
              <th class="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            ${state.sources.map(s => `
              <tr class="border-b border-gray-50 hover:bg-gray-50 transition-colors">
                <td class="px-4 py-3">
                  <div class="font-medium text-gray-900">${esc(s.name)}</div>
                  <div class="text-xs text-gray-400 truncate max-w-xs">${esc(s.url)}</div>
                  ${s.last_error ? `<div class="text-xs text-red-400 mt-0.5">⚠ ${esc(s.last_error.slice(0,60))}</div>` : ''}
                </td>
                <td class="px-4 py-3 desktop-only"><span class="bg-blue-50 text-blue-600 text-xs px-2 py-1 rounded-full uppercase font-semibold">${s.source_type}</span></td>
                <td class="px-4 py-3 text-gray-500 desktop-only">${s.last_fetched_at ? dayjs(s.last_fetched_at).fromNow() : 'Never'}</td>
                <td class="px-4 py-3 text-gray-500 desktop-only">
                  <span class="text-green-600">${s.fetch_count} fetches</span>
                  ${s.error_count > 0 ? ` · <span class="text-red-500">${s.error_count} errors</span>` : ''}
                </td>
                <td class="px-4 py-3 text-center">
                  <label class="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" ${s.enabled ? 'checked' : ''} onchange="toggleSource(${s.id}, this.checked)" class="sr-only peer">
                    <div class="w-9 h-5 bg-gray-200 peer-focus:ring-2 peer-focus:ring-indigo-300 rounded-full peer peer-checked:bg-indigo-600 transition-all after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4"></div>
                  </label>
                </td>
                <td class="px-4 py-3">
                  <button onclick="deleteSource(${s.id}, '${esc(s.name)}')" class="text-red-400 hover:text-red-600 text-xs">
                    <i class="fas fa-trash"></i>
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><p class="text-red-400">Error: ${e.message}</p></div>`;
  }
}

async function toggleSource(id, enabled) {
  await api(`/api/settings/sources/${id}`, 'PATCH', { enabled: enabled ? 1 : 0 });
  showToast(enabled ? 'Source enabled' : 'Source disabled', 'success');
}

async function deleteSource(id, name) {
  if (!confirm(`Remove source "${name}"?`)) return;
  await api(`/api/settings/sources/${id}`, 'DELETE');
  showToast('Source removed', 'success');
  loadSources();
}

function showAddSourceModal() {
  document.getElementById('modal-container').innerHTML = `
    <div class="modal-overlay" onclick="if(event.target===this)closeModal()">
      <div class="modal p-6">
        <h2 class="text-lg font-bold mb-4">Add Job Source</h2>
        <div class="space-y-4">
          <div>
            <label class="text-xs font-semibold text-gray-500 uppercase block mb-1">Name</label>
            <input id="ns-name" type="text" placeholder="e.g. Himalayas - ID Jobs" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
          </div>
          <div>
            <label class="text-xs font-semibold text-gray-500 uppercase block mb-1">Type</label>
            <select id="ns-type" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300">
              <option value="rss">RSS Feed</option>
              <option value="api">API</option>
            </select>
          </div>
          <div>
            <label class="text-xs font-semibold text-gray-500 uppercase block mb-1">URL</label>
            <input id="ns-url" type="url" placeholder="https://..." class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
          </div>
          <div>
            <label class="text-xs font-semibold text-gray-500 uppercase block mb-1">Notes (optional)</label>
            <input id="ns-notes" type="text" placeholder="Description..." class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
          </div>
        </div>
        <div class="flex gap-3 mt-6">
          <button onclick="addSource()" class="flex-1 bg-indigo-600 text-white py-2.5 rounded-lg hover:bg-indigo-700 text-sm font-semibold">Add Source</button>
          <button onclick="closeModal()" class="flex-1 bg-gray-100 text-gray-700 py-2.5 rounded-lg hover:bg-gray-200 text-sm font-semibold">Cancel</button>
        </div>
      </div>
    </div>`;
}

async function addSource() {
  const name = document.getElementById('ns-name')?.value.trim();
  const type = document.getElementById('ns-type')?.value;
  const url = document.getElementById('ns-url')?.value.trim();
  const notes = document.getElementById('ns-notes')?.value.trim();
  if (!name || !url) { showToast('Name and URL required', 'error'); return; }
  await api('/api/settings/sources', 'POST', { name, source_type: type, url, notes });
  showToast('Source added!', 'success');
  closeModal();
  loadSources();
}

// ============================================================
// SETTINGS
// ============================================================
async function loadSettings() {
  const container = document.getElementById('settings-container');
  try {
    const [settingsRes, runsRes] = await Promise.all([
      api('/api/settings'),
      api('/api/runs?limit=5'),
    ]);
    state.settings = settingsRes.data;
    const s = state.settings;
    const runs = runsRes.data || [];

    const targetTitles = tryParseJSON(s.target_titles, []).join('\n');
    const mustHave = tryParseJSON(s.must_have_keywords, []).join('\n');
    const exclusions = tryParseJSON(s.exclusion_keywords, []).join('\n');
    const companies = tryParseJSON(s.target_companies, []).join('\n');

    container.innerHTML = `
      <div class="grid md:grid-cols-2 gap-6">
        <!-- Hard Rules -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-lock text-indigo-600"></i> Hard Rules (Non-Negotiable)</h3>
          <div class="space-y-4">
            <div class="flex items-center justify-between p-3 bg-green-50 rounded-lg">
              <span class="text-sm font-medium text-gray-700"><i class="fas fa-wifi text-green-500 mr-2"></i>Remote Only</span>
              <span class="text-xs bg-green-100 text-green-700 px-2 py-1 rounded-full font-semibold">LOCKED ON</span>
            </div>
            <div class="flex items-center justify-between p-3 bg-green-50 rounded-lg">
              <span class="text-sm font-medium text-gray-700"><i class="fas fa-briefcase text-green-500 mr-2"></i>Full-Time Only</span>
              <span class="text-xs bg-green-100 text-green-700 px-2 py-1 rounded-full font-semibold">LOCKED ON</span>
            </div>
            <div>
              <label class="text-xs font-semibold text-gray-500 uppercase block mb-2">Minimum Salary ($)</label>
              <input id="set-salary" type="number" value="${s.salary_minimum}" min="0" step="5000" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
            </div>
            <div>
              <label class="text-xs font-semibold text-gray-500 uppercase block mb-2">Max Travel (%)</label>
              <input id="set-travel" type="number" value="${s.travel_max_percent}" min="0" max="100" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
            </div>
          </div>
        </div>

        <!-- Schedule -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-clock text-indigo-600"></i> Run Schedule (ET)</h3>
          <div class="space-y-4">
            <div>
              <label class="text-xs font-semibold text-gray-500 uppercase block mb-2">Morning Run Time</label>
              <input id="set-morning" type="time" value="${s.run_time_morning}" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
            </div>
            <div>
              <div class="flex items-center justify-between mb-2">
                <label class="text-xs font-semibold text-gray-500 uppercase">Midday Run</label>
                <label class="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" id="set-midday-enabled" ${s.midday_run_enabled ? 'checked' : ''} class="sr-only peer">
                  <div class="w-9 h-5 bg-gray-200 rounded-full peer peer-checked:bg-indigo-600 transition-all after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4"></div>
                </label>
              </div>
              <input id="set-midday" type="time" value="${s.run_time_midday}" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
            </div>
          </div>
        </div>

        <!-- Notifications -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-bell text-indigo-600"></i> Notifications</h3>
          <div class="space-y-4">
            <div class="flex items-center justify-between">
              <label class="text-sm text-gray-700">Daily Email Digest</label>
              <label class="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" id="set-email-enabled" ${s.email_digest_enabled ? 'checked' : ''} class="sr-only peer">
                <div class="w-9 h-5 bg-gray-200 rounded-full peer peer-checked:bg-indigo-600 transition-all after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4"></div>
              </label>
            </div>
            <div>
              <label class="text-xs font-semibold text-gray-500 uppercase block mb-2">Email Address</label>
              <input id="set-email" type="email" value="${s.email_address || ''}" class="w-full text-sm border border-gray-200 rounded-lg p-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-300">
            </div>
          </div>
        </div>

        <!-- Recent Runs -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-history text-indigo-600"></i> Recent Runs</h3>
          ${runs.length === 0 ? '<p class="text-sm text-gray-400">No runs yet. Click "Run Now" to start.</p>' : `
          <div class="space-y-2">
            ${runs.map(r => `
              <div class="flex items-center justify-between text-sm p-2 rounded-lg hover:bg-gray-50">
                <div>
                  <span class="font-medium ${r.status === 'completed' ? 'text-green-600' : r.status === 'failed' ? 'text-red-600' : 'text-yellow-600'}">
                    ${r.status === 'completed' ? '✓' : r.status === 'failed' ? '✗' : '⟳'} ${r.jobs_passed} passed
                  </span>
                  <span class="text-gray-400 ml-2">${r.jobs_filtered_out} filtered</span>
                </div>
                <span class="text-gray-400 text-xs">${dayjs(r.started_at).fromNow()}</span>
              </div>`).join('')}
          </div>`}
        </div>

        <!-- Target Titles -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-bullseye text-indigo-600"></i> Target Job Titles</h3>
          <p class="text-xs text-gray-400 mb-3">One per line. Used for title matching.</p>
          <textarea id="set-titles" rows="8" class="w-full text-sm border border-gray-200 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-indigo-300 font-mono">${esc(targetTitles)}</textarea>
        </div>

        <!-- Keywords -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-key text-indigo-600"></i> Must-Have Keywords</h3>
          <p class="text-xs text-gray-400 mb-3">Boosts match score. One per line.</p>
          <textarea id="set-keywords" rows="8" class="w-full text-sm border border-gray-200 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-indigo-300 font-mono">${esc(mustHave)}</textarea>
        </div>

        <!-- Exclusions -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-ban text-red-500"></i> Exclusion Keywords</h3>
          <p class="text-xs text-gray-400 mb-3">Jobs containing these are auto-filtered. One per line.</p>
          <textarea id="set-exclusions" rows="8" class="w-full text-sm border border-gray-200 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-indigo-300 font-mono">${esc(exclusions)}</textarea>
        </div>

        <!-- Target Companies -->
        <div class="bg-white rounded-xl border border-gray-100 p-6 shadow-sm">
          <h3 class="font-semibold text-gray-900 mb-4 flex items-center gap-2"><i class="fas fa-building text-indigo-600"></i> Target Companies</h3>
          <p class="text-xs text-gray-400 mb-3">These get a score boost. One per line.</p>
          <textarea id="set-companies" rows="8" class="w-full text-sm border border-gray-200 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-indigo-300 font-mono">${esc(companies)}</textarea>
        </div>
      </div>

      <!-- Save Button -->
      <div class="mt-6 flex justify-end">
        <button onclick="saveSettings()" class="bg-indigo-600 text-white text-sm font-semibold px-8 py-3 rounded-lg hover:bg-indigo-700 flex items-center gap-2">
          <i class="fas fa-save"></i> Save All Settings
        </button>
      </div>`;
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><p class="text-red-400">Error: ${e.message}</p></div>`;
  }
}

async function saveSettings() {
  const toList = id => document.getElementById(id)?.value.split('\n').map(s => s.trim()).filter(Boolean) || [];

  const payload = {
    salary_minimum: parseInt(document.getElementById('set-salary')?.value) || 60000,
    travel_max_percent: parseInt(document.getElementById('set-travel')?.value) ?? 10,
    run_time_morning: document.getElementById('set-morning')?.value || '06:10',
    run_time_midday: document.getElementById('set-midday')?.value || '12:10',
    midday_run_enabled: document.getElementById('set-midday-enabled')?.checked ? 1 : 0,
    email_digest_enabled: document.getElementById('set-email-enabled')?.checked ? 1 : 0,
    email_address: document.getElementById('set-email')?.value || '',
    target_titles: toList('set-titles'),
    must_have_keywords: toList('set-keywords'),
    exclusion_keywords: toList('set-exclusions'),
    target_companies: toList('set-companies'),
  };

  try {
    await api('/api/settings', 'PATCH', payload);
    showToast('Settings saved successfully!', 'success');
  } catch (e) {
    showToast('Failed to save settings', 'error');
  }
}

// ============================================================
// RUN TRIGGER
// ============================================================
async function triggerRun() {
  if (state.isRunning) return;
  state.isRunning = true;

  const btn = document.getElementById('run-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<div class="spinner" style="width:16px;height:16px;border-width:2px;border-top-color:white"></div> Running...`;
  }

  showToast('Job search running... this may take 30-60 seconds', 'info');

  try {
    const res = await api('/api/runs/trigger', 'POST', {});
    const d = res.data;
    showToast(`✓ Found ${d?.jobsPassed || 0} new matching jobs (${d?.sourcesChecked || 0} sources checked)`, 'success', 6000);
    if (state.currentPage === 'dashboard') loadJobs();
  } catch (e) {
    showToast(`Run failed: ${e.message}`, 'error');
  } finally {
    state.isRunning = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="fas fa-play"></i> Run Now`;
    }
  }
}

// ============================================================
// PAGINATION
// ============================================================
function renderPagination() {
  const container = document.getElementById('pagination');
  if (!container) return;
  const totalPages = Math.ceil(state.total / state.limit);
  const currentPage = Math.floor(state.offset / state.limit) + 1;

  if (totalPages <= 1) { container.classList.add('hidden'); return; }
  container.classList.remove('hidden');

  let html = '';
  if (currentPage > 1) html += `<button onclick="changePage(${currentPage - 2})" class="px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm hover:bg-gray-50">‹ Prev</button>`;

  for (let i = 1; i <= Math.min(totalPages, 7); i++) {
    html += `<button onclick="changePage(${i - 1})" class="px-3 py-2 ${i === currentPage ? 'bg-indigo-600 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'} rounded-lg text-sm">${i}</button>`;
  }

  if (currentPage < totalPages) html += `<button onclick="changePage(${currentPage})" class="px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm hover:bg-gray-50">Next ›</button>`;
  container.innerHTML = html;
}

function changePage(pageIndex) {
  state.offset = pageIndex * state.limit;
  loadJobs(false);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============================================================
// UTILITIES
// ============================================================
async function api(path, method = 'GET', body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body && method !== 'GET') opts.body = JSON.stringify(body);

  const res = await fetch(path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

function esc(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function tryParseJSON(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

function formatSalary(min, max, text) {
  if (text) return text;
  if (min && max && min !== max) return `$${(min/1000).toFixed(0)}k–$${(max/1000).toFixed(0)}k`;
  if (min) return `$${(min/1000).toFixed(0)}k+`;
  return 'See listing';
}

function formatStatus(status) {
  const labels = {
    new: 'New',
    saved: 'Saved',
    applied: 'Applied',
    interview: 'Interview',
    offer: 'Offer',
    rejected: 'Rejected',
    not_interested: 'Not Interested',
  };
  return labels[status] || status;
}

function renderSkeletons(count) {
  return Array(count).fill(0).map(() => `
    <div class="bg-white rounded-xl border border-gray-100 p-5 mb-3 shadow-sm">
      <div class="flex items-start gap-4">
        <div class="shimmer w-11 h-11 rounded-full"></div>
        <div class="flex-1 space-y-2">
          <div class="shimmer h-4 w-3/4 rounded"></div>
          <div class="shimmer h-3 w-1/2 rounded"></div>
          <div class="shimmer h-3 w-1/3 rounded"></div>
        </div>
      </div>
    </div>`).join('');
}

function showToast(message, type = 'info', duration = 4000) {
  const colors = { success: 'bg-green-600', error: 'bg-red-600', info: 'bg-indigo-600', warning: 'bg-yellow-500' };
  const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle', warning: 'fa-exclamation-triangle' };

  const id = 'toast-' + Date.now();
  const container = document.getElementById('toast-container');
  const div = document.createElement('div');
  div.id = id;
  div.className = `${colors[type]} text-white text-sm px-4 py-3 rounded-xl shadow-lg mb-2 flex items-center gap-2 max-w-xs`;
  div.innerHTML = `<i class="fas ${icons[type]}"></i><span>${esc(message)}</span>`;
  container.appendChild(div);

  setTimeout(() => { div.style.opacity = '0'; div.style.transform = 'translateX(100px)'; setTimeout(() => div.remove(), 300); }, duration);
}

// ============================================================
// INIT
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  loadJobs();
  // Load stats for badges
  api('/api/pipeline').then(r => {
    const data = r.data || {};
    const total = Object.values(data).reduce((s, arr) => s + (arr.length || 0), 0);
    const badge = document.getElementById('pipeline-badge');
    if (badge && total > 0) { badge.textContent = total; badge.classList.remove('hidden'); }
  }).catch(() => {});

  // Load last run info
  api('/api/runs/latest').then(r => {
    const run = r.data;
    const el = document.getElementById('last-run-info');
    if (el && run?.completed_at) el.textContent = `Last run: ${dayjs(run.completed_at).fromNow()}`;
  }).catch(() => {});
});
