var msg = document.getElementById('msg');
function show(e) { msg.textContent = e && e.message ? e.message : ''; }

async function insert(html) {
  show();
  try {
    await omg.editor.insertHtml(html, 'inside');
    var n = ((await omg.storage.get('inserted')) || 0) + 1;
    await omg.storage.set('inserted', n);
    document.getElementById('count').textContent = 'Inserted ' + n + ' time(s) in total.';
  } catch (e) { show(e); }
}

document.getElementById('h').onclick = function () { insert('<h2>New heading</h2>'); };
document.getElementById('p').onclick = function () { insert('<p>New paragraph.</p>'); };
document.getElementById('bad').onclick = function () { insert('<script>alert(1)<\/script>'); };

function showSelection(s) {
  document.getElementById('sel').textContent = s && s.tag ? 'Selected: <' + s.tag + '>' : 'Nothing selected';
}
omg.ready.then(async function () {
  await omg.events.on('selection.changed', showSelection);
  showSelection(await omg.editor.getSelection());
  var n = await omg.storage.get('inserted');
  if (n) document.getElementById('count').textContent = 'Inserted ' + n + ' time(s) in total.';
});
