from pathlib import Path
import base64,json,re,zipfile
root=Path(__file__).resolve().parent
html=(root/'index.html').read_text(encoding='utf-8')
html=html.replace('<link rel="stylesheet" href="styles.css">','<style>'+ (root/'styles.css').read_text(encoding='utf-8')+'</style>')
html=re.sub(r'<div class="download-links">.*?</div>','<span class="prototype-label">単体HTML版</span>',html)
app=(root/'app.js').read_text(encoding='utf-8')
qr={t:'data:image/svg+xml;base64,'+base64.b64encode((root/f'assets/{t}-qr.svg').read_bytes()).decode() for t in ('pair','receipt')}
app='const EMBEDDED_QR='+json.dumps(qr)+';\n'+app.replace('assets/${type}-qr.svg','${EMBEDDED_QR[type]}')
app=app.replace("fetch('/api/comments',", "(location.protocol==='file:'?Promise.reject(new Error('offline')):fetch('/api/comments',")
# Close the conditional fetch expression at the two exact call sites.
app=app.replace("{cache:'no-store'});", "{cache:'no-store'}));").replace("body:JSON.stringify(entry)});", "body:JSON.stringify(entry)}));")
app=app.replace('コメントは端末間で共有し、このモックの保存先に残ります。','単体HTMLのコメントはこのブラウザに保存します。書き出して共有できます。')
html=html.replace('<script src="screens.js"></script>','<script>'+(root/'screens.js').read_text(encoding='utf-8').replace('</script','<\\/script')+'</script>')
html=html.replace('<script src="app.js"></script>','<script>'+app.replace('</script','<\\/script')+'</script>')
(root/'thinking-accounting-demo.html').write_text(html,encoding='utf-8')
with zipfile.ZipFile(root/'thinking-accounting-demo.zip','w',zipfile.ZIP_DEFLATED) as z:
    for name in ['thinking-accounting-demo.html','index.html','styles.css','screens.js','app.js','preview-server.mjs','build-export.py','README.txt','assets/pair-qr.svg','assets/receipt-qr.svg']:
        z.write(root/name,'thinking-accounting-demo/'+name)
print('Exported standalone HTML and editable ZIP.')
