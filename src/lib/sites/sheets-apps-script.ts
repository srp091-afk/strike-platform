/** Готовый скрипт для Google Таблицы. Вставляется в Apps Script как есть. */
export const SHEETS_APPS_SCRIPT = `function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var data = JSON.parse(e.postData.contents);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Дата', 'Сайт', 'Имя', 'Телефон', 'Email', 'Мессенджер', 'Ответы квиза', 'Файл', 'Бонус', 'UTM']);
  }
  sheet.appendRow([
    data.date || '',
    data.site || '',
    data.name || '',
    data.phone || '',
    data.email || '',
    data.messenger || '',
    data.answers || '',
    data.fileUrl || '',
    data.bonus || '',
    data.utm || ''
  ]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}`;
