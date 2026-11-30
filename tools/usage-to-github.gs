/**
 * Publishes the "app usage" sheet to this repository as usage.csv, once a day.
 *
 * This runs in Google Apps Script, NOT in the website. A page served from GitHub Pages
 * cannot write to the repository without shipping a token to the browser, where anyone
 * could read it, so the write happens from here: the token lives in Script Properties on
 * Google's servers and never reaches a page.
 *
 * Setup, once:
 *   1. Create a fine-grained personal access token scoped to this repository only,
 *      with Repository permissions -> Contents: Read and write.
 *   2. Project Settings -> Script Properties -> add  GITHUB_TOKEN  = that token.
 *      Do not paste the token into this file, or into the repository.
 *   3. Run publishUsageCsv() once by hand and approve the permissions prompt.
 *   4. Run installDailyTrigger() once.
 *
 * Nothing is committed when the sheet has not changed, so the history stays readable.
 */

var REPO = 'raymalonemac/terra-editor-web';
var BRANCH = 'main';
var SHEET_ID = '1KDIyx_CCDvQ-VVzMRRpJobnpr0wL7TXcw5DD2Q3GfRk';
var TAB = 'TERRA';
var PATH = 'usage.csv';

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
  commitIfChanged(PATH, toCsv(values), 'Update usage data');
}

function cell(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
  }
  var s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows) {
  return rows.map(function (r) { return r.map(cell).join(','); }).join('\n') + '\n';
}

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
    if (existing === content) return;
  } else if (get.getResponseCode() !== 404) {
    throw new Error('GitHub GET -> ' + get.getResponseCode() + ' ' + get.getContentText().slice(0, 200));
  }

  var payload = {
    message: message,
    content: Utilities.base64Encode(Utilities.newBlob(content).getBytes()),
    branch: BRANCH
  };
  if (sha) payload.sha = sha;

  var put = api(path, { method: 'put', contentType: 'application/json', payload: JSON.stringify(payload) });
  if (put.getResponseCode() >= 300) {
    throw new Error('GitHub PUT -> ' + put.getResponseCode() + ' ' + put.getContentText().slice(0, 300));
  }
}
