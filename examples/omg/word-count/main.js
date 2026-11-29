// Runs inside the extension sandbox. `omg` is the only API available.
function wordsOf(html) {
  var text = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  var m = text.match(/[\p{L}\p{N}']+/gu);
  return m ? m.length : 0;
}

omg.commands.register('count', async function () {
  var doc = await omg.editor.getDocument();
  var n = wordsOf(doc.html);
  var previous = await omg.storage.get('last');
  await omg.storage.set('last', n);
  await omg.ui.notify(n + ' words' + (previous === null ? '' : ' (last time: ' + previous + ')'));
});
