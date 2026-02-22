"""
Remote Compass – Flask/SQLite Backend
Katlyn Brown's private job search tracker
"""

import sqlite3
import json
import re
import os
import threading
import urllib.request
import urllib.error
from datetime import datetime, timezone
from flask import Flask, request, jsonify, send_from_directory, send_file

# ──────────────────────────────────────────────────────────────────────────────
# App Setup
# ──────────────────────────────────────────────────────────────────────────────

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH  = os.path.join(BASE_DIR, 'data', 'remote-compass.db')
os.makedirs(os.path.join(BASE_DIR, 'data'), exist_ok=True)

app = Flask(__name__, static_folder=BASE_DIR)
app.config['JSON_SORT_KEYS'] = False

# ──────────────────────────────────────────────────────────────────────────────
# Database
# ──────────────────────────────────────────────────────────────────────────────

_local = threading.local()

def get_db():
    if not hasattr(_local, 'conn'):
        conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        _local.conn = conn
    return _local.conn

def db_one(sql, params=()):
    row = get_db().execute(sql, params).fetchone()
    return dict(row) if row else None

def db_all(sql, params=()):
    rows = get_db().execute(sql, params).fetchall()
    return [dict(r) for r in rows]

def db_run(sql, params=()):
    c = get_db().execute(sql, params)
    get_db().commit()
    return c.lastrowid

def init_db():
    schema = """
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      salary_minimum INTEGER NOT NULL DEFAULT 60000,
      travel_max_percent INTEGER NOT NULL DEFAULT 10,
      remote_only INTEGER NOT NULL DEFAULT 1,
      full_time_only INTEGER NOT NULL DEFAULT 1,
      timezone TEXT NOT NULL DEFAULT 'America/New_York',
      run_time_morning TEXT NOT NULL DEFAULT '06:10',
      run_time_midday TEXT NOT NULL DEFAULT '12:10',
      midday_run_enabled INTEGER NOT NULL DEFAULT 1,
      email_digest_enabled INTEGER NOT NULL DEFAULT 1,
      email_address TEXT DEFAULT 'katyrbrown96@gmail.com',
      target_titles TEXT NOT NULL DEFAULT '["Instructional Designer","eLearning Developer","Learning Experience Designer","LXD","Learning Designer","Curriculum Designer","Curriculum Developer","Training Developer","Content Designer","Educational Technologist","Training Specialist","L&D Specialist","Customer Education","Developer Education","Technical Training","Training Program Manager"]',
      must_have_keywords TEXT NOT NULL DEFAULT '["remote","ADDIE","instructional design","eLearning","LMS","SCORM","Articulate","Storyline","Rise","Canvas","Moodle","learning","training","curriculum"]',
      exclusion_keywords TEXT NOT NULL DEFAULT '["on-site","onsite","in-office","in office","contract","contractor","part-time","part time","temporary","temp","intern","internship"]',
      target_companies TEXT NOT NULL DEFAULT '["Articulate","Adobe","Coursera","Udemy","LinkedIn Learning","Skillsoft","Pluralsight","edX","WGU","SNHU","Instructure","D2L","Absorb","Google","Microsoft","Salesforce","HubSpot","Atlassian","Zoom","GitLab","Zapier","Automattic","Pearson","McGraw Hill","AllenComm","GP Strategies","Intellum"]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS job_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK(source_type IN ('rss','api','sitemap')),
      url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_fetched_at DATETIME,
      fetch_count INTEGER DEFAULT 0,
      error_count INTEGER DEFAULT 0,
      last_error TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO job_sources (id, name, source_type, url, enabled, notes) VALUES
      (1,  'RemoteOK RSS',          'rss', 'https://remoteok.com/remote-learning-jobs.rss', 1, 'Remote-first board, learning category'),
      (2,  'We Work Remotely',      'rss', 'https://weworkremotely.com/categories/remote-design-jobs.rss', 1, 'Remote design/edu jobs'),
      (3,  'We Work Remotely All',  'rss', 'https://weworkremotely.com/remote-jobs.rss', 1, 'All remote jobs feed'),
      (4,  'Jobicy Training',       'rss', 'https://jobicy.com/?feed=job_feed&job_categories=design&job_types=full-time&search_keywords=instructional', 1, 'Jobicy filtered feed'),
      (5,  'Jobicy Education',      'rss', 'https://jobicy.com/?feed=job_feed&job_categories=design&job_types=full-time&search_keywords=learning', 1, 'Jobicy edu feed'),
      (6,  'Working Nomads',        'rss', 'https://www.workingnomads.com/feed', 1, 'Remote nomad feed'),
      (7,  'Remote.co',             'rss', 'https://remote.co/remote-jobs/feed/', 1, 'Remote.co general'),
      (8,  'Authentic Jobs',        'rss', 'https://authenticjobs.com/jobs/feed/?search=instructional+designer', 1, 'Design/tech jobs'),
      (9,  'Himalayas',             'rss', 'https://himalayas.app/jobs/rss?q=instructional+designer&remote=true', 1, 'Remote aggregator'),
      (10, 'Remotive L&D',          'rss', 'https://remotive.com/remote-jobs/feed/all?category=all&search=instructional+designer', 1, 'Remotive board');

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_id TEXT,
      source_id INTEGER REFERENCES job_sources(id),
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT,
      url TEXT NOT NULL UNIQUE,
      description TEXT,
      salary_min INTEGER,
      salary_max INTEGER,
      salary_text TEXT,
      salary_listed INTEGER NOT NULL DEFAULT 0,
      is_remote INTEGER NOT NULL DEFAULT 0,
      remote_confirmed INTEGER NOT NULL DEFAULT 0,
      is_full_time INTEGER NOT NULL DEFAULT 0,
      travel_percent INTEGER,
      travel_text TEXT,
      travel_listed INTEGER NOT NULL DEFAULT 0,
      posted_at DATETIME,
      fetched_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      match_score INTEGER DEFAULT 0,
      match_reasons TEXT,
      passes_filters INTEGER NOT NULL DEFAULT 0,
      filter_fail_reason TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','saved','applied','interview','offer','rejected','not_interested')),
      notes TEXT,
      tags TEXT,
      reminder_at DATETIME,
      applied_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS job_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT NOT NULL,
      notes TEXT,
      changed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS job_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_type TEXT NOT NULL DEFAULT 'scheduled' CHECK(run_type IN ('scheduled','manual','test')),
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      sources_checked INTEGER DEFAULT 0,
      jobs_fetched INTEGER DEFAULT 0,
      jobs_new INTEGER DEFAULT 0,
      jobs_duplicates INTEGER DEFAULT 0,
      jobs_filtered_out INTEGER DEFAULT 0,
      jobs_passed INTEGER DEFAULT 0,
      top_match_score INTEGER DEFAULT 0,
      status TEXT DEFAULT 'running' CHECK(status IN ('running','completed','failed')),
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_posted_at ON jobs(posted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_match_score ON jobs(match_score DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_passes_filters ON jobs(passes_filters);
    """
    db = get_db()
    db.executescript(schema)
    db.commit()
    print("[DB] Schema ready")

# ──────────────────────────────────────────────────────────────────────────────
# Parser
# ──────────────────────────────────────────────────────────────────────────────

def extract_salary(text, hint=''):
    combined = f"{hint} {text}"
    amounts = []

    for m in re.finditer(r'\$\s*([\d,]+)\s*(?:k|K)?(?:\s*[-–to]+\s*\$?\s*([\d,]+)\s*(?:k|K)?)?', combined):
        v = float(m.group(1).replace(',',''))
        if v < 1000: v *= 1000
        if 20000 <= v <= 500000: amounts.append(v)
        if m.group(2):
            v2 = float(m.group(2).replace(',',''))
            if v2 < 1000: v2 *= 1000
            if 20000 <= v2 <= 500000: amounts.append(v2)

    for m in re.finditer(r'\b(\d{2,3})[kK]\b', combined):
        v = int(m.group(1)) * 1000
        if 30000 <= v <= 500000: amounts.append(v)

    if not amounts:
        return {'listed': False, 'min': None, 'max': None, 'text': None}

    amounts.sort()
    mn, mx = amounts[0], amounts[-1]
    text_out = hint or f"${int(mn/1000)}k{'–$'+str(int(mx/1000))+'k' if mx != mn else ''}"
    return {'listed': True, 'min': int(mn), 'max': int(mx) if mx != mn else None, 'text': text_out}


def detect_remote(text):
    indicators = ['remote','work from home','work-from-home','wfh','distributed team','home office','telecommute','virtual position','remote-first','100% remote','anywhere']
    blockers   = ['on-site only','onsite only','must be local','no remote','in-person required','office required']
    lc = text.lower()
    return any(r in lc for r in indicators) and not any(b in lc for b in blockers)


def detect_full_time(text):
    lc = text.lower()
    non_ft = ['part-time','part time','contract only','freelance','temporary','per diem']
    return not any(n in lc for n in non_ft)


def detect_travel(text):
    lc = text.lower()
    for pat in [
        r'travel(?:\s+up\s+to|approximately|about)?\s*:?\s*(\d+)\s*%',
        r'(\d+)\s*%\s*(?:travel|traveling)',
        r'up\s+to\s+(\d+)\s*%\s*travel',
    ]:
        m = re.search(pat, lc)
        if m:
            pct = int(m.group(1))
            return {'percent': pct, 'text': f"{pct}% travel", 'listed': True}
    if 'no travel' in lc or '0% travel' in lc:
        return {'percent': 0, 'text': 'No travel', 'listed': True}
    if 'minimal travel' in lc or 'occasional travel' in lc:
        return {'percent': 5, 'text': 'Minimal travel', 'listed': True}
    if 'frequent travel' in lc or 'extensive travel' in lc:
        return {'percent': 50, 'text': 'Frequent travel', 'listed': True}
    return {'percent': None, 'text': None, 'listed': False}


def parse_date(s):
    if not s: return None
    for fmt in ['%a, %d %b %Y %H:%M:%S %z','%a, %d %b %Y %H:%M:%S %Z',
                '%Y-%m-%dT%H:%M:%S%z','%Y-%m-%dT%H:%M:%SZ','%Y-%m-%d %H:%M:%S']:
        try: return datetime.strptime(s.strip(), fmt).strftime('%Y-%m-%d %H:%M:%S')
        except: pass
    try:
        from email.utils import parsedate_to_datetime
        return parsedate_to_datetime(s).strftime('%Y-%m-%d %H:%M:%S')
    except: pass
    return None


def strip_html(html):
    if not html: return ''
    text = re.sub(r'<[^>]+>', ' ', html)
    for e, r in [('&amp;','&'),('&lt;','<'),('&gt;','>'),('&quot;','"'),('&#39;',"'"),('&nbsp;',' '),('&#8203;','')]:
        text = text.replace(e, r)
    return re.sub(r'\s+', ' ', text).strip()


def decode_entities(s):
    if not s: return ''
    for e, r in [('&amp;','&'),('&lt;','<'),('&gt;','>'),('&quot;','"'),('&#39;',"'"),('&apos;',"'"),('&nbsp;',' ')]:
        s = s.replace(e, r)
    s = re.sub(r'&#(\d+);', lambda m: chr(int(m.group(1))), s)
    return s.strip()


def extract_tag(xml, tag):
    m = re.search(rf'<{tag}[^>]*><!\[CDATA\[([\s\S]*?)\]\]></{tag}>', xml, re.IGNORECASE)
    if m: return m.group(1).strip()
    m = re.search(rf'<{tag}[^>]*>([\s\S]*?)</{tag}>', xml, re.IGNORECASE)
    return m.group(1).strip() if m else ''


def parse_rss_item(xml):
    title   = decode_entities(extract_tag(xml, 'title'))
    link    = (extract_tag(xml, 'link') or extract_tag(xml, 'guid')).strip('<> ')
    desc    = decode_entities(extract_tag(xml, 'description') or extract_tag(xml, 'content:encoded'))
    pubdate = extract_tag(xml, 'pubDate') or extract_tag(xml, 'dc:date')
    guid    = extract_tag(xml, 'guid')
    company = extract_tag(xml, 'company') or extract_tag(xml, 'source') or extract_tag(xml, 'author') or ''

    if not company:
        m = re.match(r'^([^:]+?)\s*:\s+(.+)', title)
        if m: company = m.group(1).strip()
        else:
            m = re.search(r'\bat\s+([A-Z][^|–\-]+?)(?:\s*[|–\-]|$)', title)
            if m: company = m.group(1).strip()

    location = extract_tag(xml, 'location') or ''
    if not location and re.search(r'\b(remote|work from home|WFH)\b', desc + title, re.I):
        location = 'Remote'

    return {'title': title, 'link': link, 'description': desc, 'pubDate': pubdate,
            'guid': guid, 'company': company or 'Unknown Company', 'location': location}


def parse_rss_feed(xml, source_name):
    items = []
    for m in re.finditer(r'<item>([\s\S]*?)</item>', xml, re.IGNORECASE):
        try:
            item = parse_rss_item(m.group(1))
            if item['title'] and item['link']:
                items.append(item)
        except Exception as e:
            print(f"[Parser] Item error ({source_name}): {e}")
    return items


def normalize_rss_job(item):
    full = f"{item['title']} {item.get('description','')} {item.get('location','')}".lower()
    sal  = extract_salary(full)
    rem  = detect_remote(full)
    ft   = detect_full_time(full)
    trav = detect_travel(full)
    pd   = parse_date(item.get('pubDate'))

    title = item['title']
    m = re.match(r'^([^:]+?)\s*:\s+(.+)', title)
    if m: title = m.group(2).strip()

    company = item.get('company','Unknown')
    company = re.sub(r'^\[|\]$', '', company)
    company = re.sub(r'hiring|careers?|jobs?', '', company, flags=re.I).strip() or 'Unknown Company'

    return {
        'external_id': item.get('guid') or item['link'],
        'title': title.strip(),
        'company': company,
        'location': item.get('location') or ('Remote' if rem else None),
        'url': item['link'],
        'description': strip_html(item.get('description',''))[:3000] if item.get('description') else None,
        'salary_text': sal.get('text'), 'salary_min': sal.get('min'), 'salary_max': sal.get('max'), 'salary_listed': sal['listed'],
        'is_remote': rem, 'is_full_time': ft,
        'travel_percent': trav.get('percent'), 'travel_text': trav.get('text'), 'travel_listed': trav['listed'],
        'posted_at': pd,
    }

# ──────────────────────────────────────────────────────────────────────────────
# Scorer
# ──────────────────────────────────────────────────────────────────────────────

TARGET_TITLES = [
    'instructional designer','instructional design','senior instructional designer',
    'elearning developer','elearning designer','elearning specialist','e-learning developer','e-learning designer',
    'learning experience designer','learning experience design','learning designer',
    'learning & development','l&d specialist','l&d manager','curriculum designer','curriculum developer',
    'training developer','training specialist','training designer','training content',
    'content designer','content developer','educational technologist',
    'customer education','customer enablement','developer education','technical training',
    'training program manager','learning architect','multimedia learning','digital learning',
    'course designer','course developer','learning specialist','learning consultant',
    'learning program manager','education specialist','talent development',
]

TITLE_FRAGMENTS = [
    'instructional','elearning','e-learning','learning design','curriculum',
    'training dev','training design','learning exp','course dev','course design',
    'educational tech','learning tech','talent dev','l&d','learning & dev','learning and dev',
    'enablement','customer education','developer education',
]

SKILL_KEYWORDS = [
    ('articulate storyline', 8), ('storyline 360', 8), ('articulate rise', 7), ('rise 360', 7),
    ('adobe captivate', 7), ('scorm', 6), ('xapi', 6), ('tin can', 5),
    ('addie', 7), ('sam model', 6), ('adult learning', 6), ('instructional design', 8),
    ('learning management', 5), ('canvas lms', 6), ('moodle', 5), ('blackboard', 4),
    ('cornerstone', 4), ('workday learning', 4), ('microlearning', 5), ('gamification', 4),
    ('branching scenarios', 5), ('storyboarding', 5), ('needs analysis', 4),
    ('curriculum development', 7), ('course development', 6),
    ('elearning development', 6), ('e-learning development', 6),
    ('learning objectives', 4), ('adult learning theory', 5), ('blended learning', 5),
    ('video production', 4), ('adobe premiere', 4), ('adobe suite', 3),
    ('accessibility', 3), ('wcag', 4), ('508 compliance', 4), ('universal design', 3),
    ('quality matters', 4), ('udl', 3), ('performance consulting', 4),
    ('stakeholder', 2), ('subject matter expert', 3), ('sme', 3),
]

COMPANY_BOOSTS = {
    'articulate': 15, 'adobe': 12, 'coursera': 12, 'udemy': 10, 'linkedin learning': 12,
    'skillsoft': 10, 'pluralsight': 10, 'edx': 10, 'wgu': 10, 'snhu': 10,
    'instructure': 12, 'd2l': 10, 'absorb': 8, 'google': 10, 'microsoft': 8,
    'salesforce': 8, 'hubspot': 10, 'atlassian': 8, 'zoom': 8, 'gitlab': 12,
    'zapier': 10, 'automattic': 10, 'pearson': 8, 'mcgraw': 8,
    'allencomm': 12, 'gp strategies': 10, 'intellum': 10, 'deloitte': 6,
}


def score_and_filter_job(job, settings):
    reasons = []
    raw = 0

    title_lc   = (job.get('title') or '').lower()
    desc_lc    = (job.get('description') or '').lower()
    company_lc = (job.get('company') or '').lower()
    full       = f"{title_lc} {desc_lc} {company_lc}"

    # Hard filters – exclusions
    exclusions = json.loads(settings.get('exclusion_keywords') or '[]')
    for kw in exclusions:
        if kw.lower() in full:
            return {'score': 0, 'reasons': [f'❌ Excluded: {kw}'], 'passes': False, 'fail_reason': f'Excluded keyword: {kw}'}

    # Remote
    if settings.get('remote_only') and not job.get('is_remote'):
        return {'score': 0, 'reasons': ['❌ Not remote'], 'passes': False, 'fail_reason': 'Not remote'}

    # Full-time
    if settings.get('full_time_only') and not job.get('is_full_time'):
        return {'score': 0, 'reasons': ['❌ Not full-time'], 'passes': False, 'fail_reason': 'Not full-time'}

    # Salary
    sal_min = job.get('salary_min')
    if job.get('salary_listed') and sal_min and sal_min < settings.get('salary_minimum', 60000):
        return {'score': 0, 'reasons': [f'❌ Salary ${sal_min} below minimum'], 'passes': False, 'fail_reason': 'Salary below minimum'}

    # Travel
    travel_pct = job.get('travel_percent')
    if job.get('travel_listed') and travel_pct is not None and travel_pct > settings.get('travel_max_percent', 10):
        return {'score': 0, 'reasons': [f'❌ Travel {travel_pct}% too high'], 'passes': False, 'fail_reason': 'Travel exceeds max'}

    # Title scoring
    parsed_titles = json.loads(settings.get('target_titles') or '[]')
    title_score = 0
    for t in parsed_titles:
        tl = t.lower()
        if title_lc == tl: title_score = max(title_score, 40); reasons.append(f'🎯 Exact title: {t}'); break
        elif tl in title_lc: title_score = max(title_score, 35); reasons.append(f'✓ Title contains: {t}')
        elif title_lc in tl: title_score = max(title_score, 25); reasons.append(f'✓ Title related: {t}')

    if title_score == 0:
        for tgt in TARGET_TITLES:
            if tgt in title_lc: title_score = max(title_score, 30); reasons.append(f'✓ Title keyword: {tgt}'); break

    if title_score == 0:
        for frag in TITLE_FRAGMENTS:
            if frag in title_lc: title_score = max(title_score, 25); reasons.append(f'✓ Title fragment: {frag}'); break

    if title_score == 0 and desc_lc:
        for tgt in TARGET_TITLES:
            if tgt in desc_lc: title_score = max(title_score, 15); reasons.append(f'✓ Description: {tgt}'); break

    raw += title_score

    # Skill scoring
    skill_score = 0
    matched_skills = []
    for kw, weight in SKILL_KEYWORDS:
        if len(kw) <= 4:
            found = bool(re.search(rf'\b{re.escape(kw)}\b', full, re.I))
        else:
            found = kw in full
        if found:
            skill_score += weight
            matched_skills.append(kw)

    skill_contrib = min(35, skill_score)
    raw += skill_contrib
    if matched_skills:
        top5 = matched_skills[:5]
        more = f' +{len(matched_skills)-5} more' if len(matched_skills) > 5 else ''
        reasons.append(f'✓ Skills: {", ".join(top5)}{more}')

    # Company boost
    company_boost = 0
    for co, boost in COMPANY_BOOSTS.items():
        if co in company_lc:
            company_boost = boost
            reasons.append(f'⭐ Target company: {job.get("company")}')
            break
    raw += company_boost

    # Freshness bonus
    if job.get('posted_at'):
        try:
            posted = datetime.fromisoformat(job['posted_at'].replace('Z',''))
            hours_ago = (datetime.now() - posted).total_seconds() / 3600
            raw += 5 if hours_ago <= 6 else 4 if hours_ago <= 12 else 3 if hours_ago <= 24 else 2 if hours_ago <= 48 else 1
        except: pass

    if not job.get('salary_listed'): raw -= 3
    if not job.get('travel_listed'): raw -= 1

    score = max(0, min(100, raw))

    if title_score == 0 and skill_contrib < 8 and company_boost == 0:
        return {'score': score, 'reasons': reasons, 'passes': False, 'fail_reason': 'Weak match'}

    return {'score': score, 'reasons': reasons, 'passes': True}


def is_within_hours(posted_at, hours):
    if not posted_at: return True
    try:
        posted = datetime.fromisoformat(posted_at.replace('Z',''))
        return (datetime.now() - posted).total_seconds() <= hours * 3600
    except: return True

# ──────────────────────────────────────────────────────────────────────────────
# Ingestion
# ──────────────────────────────────────────────────────────────────────────────

def fetch_url(url, accept='application/rss+xml,*/*', timeout=20):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'RemoteCompass/1.0 (job-search-aggregator)',
        'Accept': accept,
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8', errors='replace')


def run_ingestion(run_type='manual'):
    db = get_db()
    run_id = db_run("INSERT INTO job_runs (run_type, status) VALUES (?, 'running')", (run_type,))

    jobs_new = jobs_passed = jobs_filtered = jobs_dupes = sources_checked = top_score = 0
    errors = []

    try:
        settings = db_one("SELECT * FROM settings WHERE id=1")
        if not settings: raise Exception("Settings not found")

        sources = db_all("SELECT * FROM job_sources WHERE enabled=1")
        existing = {r['url'] for r in db_all("SELECT url FROM jobs WHERE fetched_at > datetime('now','-14 days')")}

        for source in sources:
            sources_checked += 1
            try:
                print(f"[Ingestion] Fetching: {source['name']}")
                parsed_jobs = []

                if source['source_type'] == 'rss':
                    xml = fetch_url(source['url'])
                    items = parse_rss_feed(xml, source['name'])
                    parsed_jobs = [normalize_rss_job(i) for i in items]

                print(f"[Ingestion] {source['name']}: {len(parsed_jobs)} items")

                for job in parsed_jobs:
                    if not job.get('url'): continue
                    if job['url'] in existing: jobs_dupes += 1; continue
                    existing.add(job['url'])

                    fresh = is_within_hours(job.get('posted_at'), 168)
                    match = score_and_filter_job(job, settings)

                    last_id = db_run("""
                        INSERT OR IGNORE INTO jobs (
                          external_id, source_id, title, company, location, url, description,
                          salary_min, salary_max, salary_text, salary_listed,
                          is_remote, remote_confirmed, is_full_time,
                          travel_percent, travel_text, travel_listed,
                          posted_at, match_score, match_reasons,
                          passes_filters, filter_fail_reason, status
                        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'new')
                    """, (
                        job.get('external_id'), source['id'], job['title'], job['company'],
                        job.get('location'), job['url'], job.get('description'),
                        job.get('salary_min'), job.get('salary_max'), job.get('salary_text'),
                        1 if job.get('salary_listed') else 0,
                        1 if job.get('is_remote') else 0, 1 if job.get('is_remote') else 0,
                        1 if job.get('is_full_time') else 0,
                        job.get('travel_percent'), job.get('travel_text'), 1 if job.get('travel_listed') else 0,
                        job.get('posted_at'), match['score'], json.dumps(match['reasons']),
                        1 if (match['passes'] and fresh) else 0,
                        match.get('fail_reason') or (None if fresh else 'Posted >7 days ago'),
                    ))

                    if last_id:
                        jobs_new += 1
                        if match['passes'] and fresh:
                            jobs_passed += 1
                            if match['score'] > top_score: top_score = match['score']
                        else:
                            jobs_filtered += 1
                    else:
                        jobs_dupes += 1

                db_run("UPDATE job_sources SET last_fetched_at=CURRENT_TIMESTAMP, fetch_count=fetch_count+1, last_error=NULL WHERE id=?", (source['id'],))

            except Exception as e:
                msg = str(e)
                errors.append(f"{source['name']}: {msg}")
                print(f"[Ingestion] Error {source['name']}: {msg}")
                db_run("UPDATE job_sources SET error_count=error_count+1, last_error=? WHERE id=?", (msg[:500], source['id']))

        db_run("""
            UPDATE job_runs SET completed_at=CURRENT_TIMESTAMP, sources_checked=?, jobs_fetched=?,
            jobs_new=?, jobs_duplicates=?, jobs_filtered_out=?, jobs_passed=?, top_match_score=?, status='completed'
            WHERE id=?
        """, (sources_checked, jobs_new+jobs_dupes, jobs_new, jobs_dupes, jobs_filtered, jobs_passed, top_score, run_id))

    except Exception as e:
        errors.append(f"Fatal: {e}")
        print(f"[Ingestion] Fatal: {e}")
        db_run("UPDATE job_runs SET status='failed', error_message=?, completed_at=CURRENT_TIMESTAMP WHERE id=?", (str(e), run_id))

    return {
        'runId': run_id, 'jobsNew': jobs_new, 'jobsPassed': jobs_passed,
        'jobsFiltered': jobs_filtered, 'jobsDuplicates': jobs_dupes,
        'sourcesChecked': sources_checked, 'errors': errors,
    }

# ──────────────────────────────────────────────────────────────────────────────
# API Routes
# ──────────────────────────────────────────────────────────────────────────────

def ok(data=None, **kwargs):
    resp = {'success': True}
    if data is not None: resp['data'] = data
    resp.update(kwargs)
    return jsonify(resp)

def err(msg, code=500):
    return jsonify({'success': False, 'error': msg}), code


@app.route('/api/health')
def health():
    return ok({'status': 'ok', 'app': 'Remote Compass', 'user': 'Katlyn Brown', 'time': datetime.now().isoformat()})


# ── Jobs ──────────────────────────────────────────────────────────────────────

@app.route('/api/jobs/stats/summary')
def jobs_stats():
    try:
        stats = db_one("""
            SELECT
              COUNT(CASE WHEN passes_filters=1 AND (posted_at >= datetime('now','-7 days') OR posted_at IS NULL) THEN 1 END) as today_count,
              COUNT(CASE WHEN passes_filters=1 THEN 1 END) as total_passed,
              COUNT(CASE WHEN status='saved' THEN 1 END) as saved_count,
              COUNT(CASE WHEN status='applied' THEN 1 END) as applied_count,
              COUNT(CASE WHEN status='interview' THEN 1 END) as interview_count,
              COUNT(CASE WHEN status='offer' THEN 1 END) as offer_count,
              MAX(CASE WHEN passes_filters=1 AND (posted_at >= datetime('now','-7 days') OR posted_at IS NULL) THEN match_score END) as top_score_today,
              COUNT(CASE WHEN salary_listed=0 AND passes_filters=1 THEN 1 END) as salary_unlisted_count
            FROM jobs
        """)
        last_run = db_one("SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 1")
        return ok({'stats': stats, 'lastRun': last_run})
    except Exception as e:
        return err(str(e))


@app.route('/api/jobs')
def jobs_list():
    try:
        q           = request.args.get('q','')
        passes      = request.args.get('passes','1')
        since_hours = request.args.get('since_hours','168')
        status      = request.args.get('status','')
        salary_l    = request.args.get('salary_listed','')
        travel_l    = request.args.get('travel_listed','')
        company     = request.args.get('company','')
        source_id   = request.args.get('source_id','')
        sort        = request.args.get('sort','match_score')
        order       = request.args.get('order','desc')
        limit       = int(request.args.get('limit','50'))
        offset      = int(request.args.get('offset','0'))

        sql = "SELECT j.*, s.name as source_name FROM jobs j LEFT JOIN job_sources s ON j.source_id=s.id WHERE 1=1"
        params = []

        if passes != 'all':
            sql += " AND j.passes_filters=?"; params.append(0 if passes=='0' else 1)
        if since_hours and since_hours != 'all':
            sql += f" AND (j.posted_at >= datetime('now','-{int(since_hours)} hours') OR j.posted_at IS NULL)"
        if status:
            sql += " AND j.status=?"; params.append(status)
        if salary_l == '1': sql += " AND j.salary_listed=1"
        elif salary_l == '0': sql += " AND j.salary_listed=0"
        if travel_l == '1': sql += " AND j.travel_listed=1"
        elif travel_l == '0': sql += " AND j.travel_listed=0"
        if company: sql += " AND j.company LIKE ?"; params.append(f'%{company}%')
        if source_id: sql += " AND j.source_id=?"; params.append(int(source_id))
        if q: sql += " AND (j.title LIKE ? OR j.company LIKE ? OR j.description LIKE ?)"; params += [f'%{q}%']*3

        valid_sorts = {'match_score','posted_at','salary_min','company','created_at'}
        sort_col = sort if sort in valid_sorts else 'match_score'
        sort_dir = 'ASC' if order == 'asc' else 'DESC'
        sql += f" ORDER BY j.{sort_col} {sort_dir} NULLS LAST LIMIT ? OFFSET ?"
        params += [limit, offset]

        data = db_all(sql, params)

        # Count
        csql = "SELECT COUNT(*) as total FROM jobs j WHERE 1=1"
        cp = []
        if passes != 'all': csql += " AND j.passes_filters=?"; cp.append(0 if passes=='0' else 1)
        if since_hours and since_hours != 'all': csql += f" AND (j.posted_at >= datetime('now','-{int(since_hours)} hours') OR j.posted_at IS NULL)"
        if status: csql += " AND j.status=?"; cp.append(status)
        if q: csql += " AND (j.title LIKE ? OR j.company LIKE ?)"; cp += [f'%{q}%']*2
        total = (db_one(csql, cp) or {}).get('total', 0)

        return jsonify({'success': True, 'data': data, 'total': total, 'limit': limit, 'offset': offset})
    except Exception as e:
        return err(str(e))


@app.route('/api/jobs/<int:job_id>')
def job_detail(job_id):
    try:
        job = db_one("SELECT j.*, s.name as source_name FROM jobs j LEFT JOIN job_sources s ON j.source_id=s.id WHERE j.id=?", (job_id,))
        if not job: return err('Job not found', 404)
        return ok(job)
    except Exception as e:
        return err(str(e))


@app.route('/api/jobs/<int:job_id>/status', methods=['PATCH'])
def update_job_status(job_id):
    try:
        body = request.get_json()
        valid = {'new','saved','applied','interview','offer','rejected','not_interested'}
        if body.get('status') not in valid: return err('Invalid status', 400)
        current = db_one("SELECT status FROM jobs WHERE id=?", (job_id,))
        if not current: return err('Job not found', 404)
        applied_sql = ", applied_at=CURRENT_TIMESTAMP" if body['status'] == 'applied' else ""
        db_run(f"UPDATE jobs SET status=?, notes=COALESCE(?,notes), updated_at=CURRENT_TIMESTAMP{applied_sql} WHERE id=?",
               (body['status'], body.get('notes'), job_id))
        db_run("INSERT INTO job_status_history (job_id, old_status, new_status, notes) VALUES (?,?,?,?)",
               (job_id, current['status'], body['status'], body.get('notes')))
        return ok(message=f"Status updated to {body['status']}")
    except Exception as e:
        return err(str(e))


@app.route('/api/jobs/<int:job_id>', methods=['PATCH'])
def update_job(job_id):
    try:
        body = request.get_json()
        tags = json.dumps(body['tags']) if body.get('tags') is not None else None
        db_run("UPDATE jobs SET notes=COALESCE(?,notes), tags=COALESCE(?,tags), reminder_at=COALESCE(?,reminder_at), updated_at=CURRENT_TIMESTAMP WHERE id=?",
               (body.get('notes'), tags, body.get('reminder_at'), job_id))
        return ok(message='Job updated')
    except Exception as e:
        return err(str(e))


# ── Pipeline ──────────────────────────────────────────────────────────────────

@app.route('/api/pipeline')
def pipeline():
    try:
        status_filter = request.args.get('status','')
        sql = "SELECT j.*, s.name as source_name FROM jobs j LEFT JOIN job_sources s ON j.source_id=s.id WHERE j.status NOT IN ('new','not_interested')"
        params = []
        if status_filter: sql += " AND j.status=?"; params.append(status_filter)
        sql += " ORDER BY j.updated_at DESC"
        rows = db_all(sql, params)
        grouped = {'saved':[],'applied':[],'interview':[],'offer':[],'rejected':[]}
        for job in rows:
            if job['status'] in grouped: grouped[job['status']].append(job)
        return ok(grouped)
    except Exception as e:
        return err(str(e))


@app.route('/api/pipeline/history/<int:job_id>')
def pipeline_history(job_id):
    try:
        h = db_all("SELECT * FROM job_status_history WHERE job_id=? ORDER BY changed_at DESC", (job_id,))
        return ok(h)
    except Exception as e:
        return err(str(e))


@app.route('/api/pipeline/reminders')
def pipeline_reminders():
    try:
        r = db_all("SELECT * FROM jobs WHERE reminder_at IS NOT NULL AND reminder_at >= datetime('now') AND reminder_at <= datetime('now','+7 days') AND status NOT IN ('rejected','not_interested') ORDER BY reminder_at ASC LIMIT 10")
        return ok(r)
    except Exception as e:
        return err(str(e))


# ── Settings ──────────────────────────────────────────────────────────────────

@app.route('/api/settings', methods=['GET'])
def get_settings():
    try:
        return ok(db_one("SELECT * FROM settings WHERE id=1"))
    except Exception as e:
        return err(str(e))


@app.route('/api/settings', methods=['PATCH'])
def update_settings():
    try:
        body = request.get_json()
        fields, params = [], []
        for key in ['salary_minimum','travel_max_percent','timezone','run_time_morning',
                    'run_time_midday','midday_run_enabled','email_digest_enabled','email_address']:
            if key in body: fields.append(f"{key}=?"); params.append(body[key])
        for key in ['target_titles','must_have_keywords','exclusion_keywords','target_companies']:
            if key in body: fields.append(f"{key}=?"); params.append(json.dumps(body[key]))
        if not fields: return err('No fields to update', 400)
        fields.append('updated_at=CURRENT_TIMESTAMP')
        params.append(1)
        db_run(f"UPDATE settings SET {', '.join(fields)} WHERE id=?", params)
        return ok(db_one("SELECT * FROM settings WHERE id=1"), message='Settings saved')
    except Exception as e:
        return err(str(e))


@app.route('/api/settings/sources', methods=['GET'])
def get_sources():
    try:
        return ok(db_all("SELECT * FROM job_sources ORDER BY enabled DESC, name ASC"))
    except Exception as e:
        return err(str(e))


@app.route('/api/settings/sources/<int:src_id>', methods=['PATCH'])
def update_source(src_id):
    try:
        body = request.get_json()
        fields, params = [], []
        if 'enabled' in body: fields.append('enabled=?'); params.append(body['enabled'])
        if 'url' in body: fields.append('url=?'); params.append(body['url'])
        if 'name' in body: fields.append('name=?'); params.append(body['name'])
        params.append(src_id)
        db_run(f"UPDATE job_sources SET {', '.join(fields)} WHERE id=?", params)
        return ok(message='Source updated')
    except Exception as e:
        return err(str(e))


@app.route('/api/settings/sources', methods=['POST'])
def add_source():
    try:
        body = request.get_json()
        if not body.get('name') or not body.get('url') or not body.get('source_type'):
            return err('name, url, source_type required', 400)
        last = db_run("INSERT INTO job_sources (name, source_type, url, notes) VALUES (?,?,?,?)",
                      (body['name'], body['source_type'], body['url'], body.get('notes')))
        return ok({'id': last}, message='Source added')
    except Exception as e:
        return err(str(e))


@app.route('/api/settings/sources/<int:src_id>', methods=['DELETE'])
def delete_source(src_id):
    try:
        db_run("DELETE FROM job_sources WHERE id=?", (src_id,))
        return ok(message='Source removed')
    except Exception as e:
        return err(str(e))


# ── Runs ──────────────────────────────────────────────────────────────────────

@app.route('/api/runs/trigger', methods=['POST'])
def trigger_run():
    try:
        body = request.get_json(silent=True) or {}
        run_type = 'test' if body.get('test') else 'manual'
        print(f"[Runs] {run_type} run triggered")
        result = run_ingestion(run_type)
        return ok(result, message=f"Run complete: {result['jobsPassed']} matching jobs from {result['sourcesChecked']} sources")
    except Exception as e:
        return err(str(e))


@app.route('/api/runs')
def runs_list():
    try:
        limit = int(request.args.get('limit', 20))
        return ok(db_all("SELECT * FROM job_runs ORDER BY started_at DESC LIMIT ?", (limit,)))
    except Exception as e:
        return err(str(e))


@app.route('/api/runs/latest')
def runs_latest():
    try:
        return ok(db_one("SELECT * FROM job_runs ORDER BY started_at DESC LIMIT 1"))
    except Exception as e:
        return err(str(e))


# ── Static / SPA ──────────────────────────────────────────────────────────────

@app.route('/app.js')
def serve_appjs():
    return send_file(os.path.join(BASE_DIR, 'app.js'), mimetype='application/javascript')

@app.route('/favicon.svg')
def serve_favicon():
    return send_file(os.path.join(BASE_DIR, 'favicon.svg'), mimetype='image/svg+xml')

@app.route('/', defaults={'path': ''})
@app.route('/<path:path>')
def spa(path):
    return send_file(os.path.join(BASE_DIR, 'index.html'))


# ──────────────────────────────────────────────────────────────────────────────
# Main
# ──────────────────────────────────────────────────────────────────────────────

if __name__ == '__main__':
    init_db()
    port = int(os.environ.get('PORT', 3000))
    print(f"""
🧭 Remote Compass
  URL:  http://0.0.0.0:{port}
  DB:   {DB_PATH}
""")
    app.run(host='0.0.0.0', port=port, debug=False, threaded=True)
