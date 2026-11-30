/**
 * Publishes the "app usage" sheet to this repository as CSV, once a day.
 *
 * This runs in Google Apps Script, NOT in the website. The GitHub token stays in
 * Script Properties on Google's servers and never reaches a browser, which is the whole
 * point: a page served from GitHub Pages cannot write to the repo without exposing a
 * secret, so the write happens from here instead.
 *
 * Setup, once:
 *   1. Create a fine-grained personal access token scoped to this repository only,
 *      with Repository permissions -> Contents: Read and write.
 *   2. Project Settings -> Script Properties -> add  GITHUB_TOKEN  = that token.
 *      Do not paste the token into this file, or into the repository.
 *   3. Run installDailyTrigger() once and approve the permissions prompt.
 *   4. Run publishUsageCsv() once by hand to check it works.
 *
 * It writes usage/raw.csv (the sheet verbatim) and, when it can identify a date and a
 * country column, usage/summary.csv (visits per day per country). Nothing is committed
 * when the content has not changed, so the history stays readable.
 */

var REPO = 'raymalonemac/terra-editor-web';
var BRANCH = 'main';
var SHEET_ID = '1KDIyx_CCDvQ-VVzMRRpJobnpr0wL7TXcw5DD2Q3GfRk';
var TAB = 'TERRA';
var RAW_PATH = 'usage/raw.csv';
var SUMMARY_PATH = 'usage/summary.csv';

function installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'publishUsageCsv') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('publishUsageCsv').timeBased().atHour(4).everyDays(1).create();
}

function publishUsageCsv() {
  var sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  if (!sheet) throw new Error('No tab named ' + TAB);
  var values = sheet.getDataRange().getValues();
  if (!values.length) return;

  commitIfChanged(RAW_PATH, toCsv(values), 'Update usage data');

  var summary = summarise(values);
  if (summary) commitIfChanged(SUMMARY_PATH, summary, 'Update usage summary');
}

/* ---------- csv ---------- */

function cell(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
  var s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows) {
  return rows.map(function (r) { return r.map(cell).join(','); }).join('\n') + '\n';
}

/* ---------- summary: visits per day per country ---------- */

function summarise(values) {
  var head = values[0].map(function (h) { return String(h).toLowerCase().trim(); });
  var body = values.slice(1);
  if (!body.length) return null;

  var dateCol = head.indexOf('timestamp');
  if (dateCol < 0) dateCol = head.indexOf('date');
  if (dateCol < 0) dateCol = head.indexOf('time');
  var countryCol = -1;
  for (var i = 0; i < head.length; i++) if (head[i].indexOf('country') >= 0) countryCol = i;

  // fall back to detecting the columns by their contents
  if (dateCol < 0) for (var c = 0; c < values[0].length && dateCol < 0; c++) {
    if (Object.prototype.toString.call(body[0][c]) === '[object Date]') dateCol = c;
  }
  if (countryCol < 0) for (var c2 = 0; c2 < values[0].length && countryCol < 0; c2++) {
    if (/^[A-Za-z]{2}$/.test(String(body[0][c2]).trim())) countryCol = c2;
  }
  if (dateCol < 0) return null;

  var counts = {};
  body.forEach(function (r) {
    var d = r[dateCol];
    if (Object.prototype.toString.call(d) !== '[object Date]') {
      d = new Date(d);
      if (isNaN(d.getTime())) return;
    }
    var day = Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
    var country = countryCol >= 0 ? String(r[countryCol] || '').trim().toUpperCase() : '';
    var key = day + '\u0000' + country;
    counts[key] = (counts[key] || 0) + 1;
  });

  var rows = Object.keys(counts).sort().map(function (k) {
    var p = k.split('\u0000');
    return [p[0], p[1] || '(unknown)', counts[k]];
  });
  return toCsv([['day', 'country', 'rows']].concat(rows));
}

/* ---------- github ---------- */

function token() {
  var t = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!t) throw new Error('Set GITHUB_TOKEN in Script Properties first');
  return t;
}

function api(path, options) {
  options = options || {};
  options.muteHttpExceptions = true;
  options.headers = {
    Authorization: 'Bearer ' + token(),
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  return UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/contents/' + path, options);
}

function commitIfChanged(path, content, message) {
  var sha = null;
  var get = api(path + '?ref=' + BRANCH);
  if (get.getResponseCode() === 200) {
    var cur = JSON.parse(get.getContentText());
    sha = cur.sha;
    var existing = Utilities.newBlob(Utilities.base64Decode(cur.content.replace(/\n/g, ''))).getDataAsString();
    if (existing === content) return;            // nothing changed, skip the commit
  } else if (get.getResponseCode() !== 404) {
    throw new Error('GitHub GET ' + path + ' -> ' + get.getResponseCode() + ' ' + get.getContentText().slice(0, 200));
  }

  var payload = {
    message: message,
    content: Utilities.base64Encode(Utilities.newBlob(content).getBytes()),
    branch: BRANCH
  };
  if (sha) payload.sha = sha;

  var put = api(path, { method: 'put', contentType: 'application/json', payload: JSON.stringify(payload) });
  if (put.getResponseCode() >= 300) {
    throw new Error('GitHub PUT ' + path + ' -> ' + put.getResponseCode() + ' ' + put.getContentText().slice(0, 300));
  }
}
