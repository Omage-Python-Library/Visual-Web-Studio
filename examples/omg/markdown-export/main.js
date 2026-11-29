omg.exporters.register('outline', async function () {
  var doc = await omg.editor.getDocument();
  var lines = ['# Page outline', ''];
  var re = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, m;
  while ((m = re.exec(doc.html))) lines.push(new Array(Number(m[1])).join('  ') + '- ' + m[2].replace(/<[^>]+>/g, '').trim());
  return { files: [
    { name: 'page.html', content: doc.html },
    { name: 'style.css', content: doc.css },
    { name: 'outline.md', content: lines.join('\n') + '\n' }
  ] };
});
