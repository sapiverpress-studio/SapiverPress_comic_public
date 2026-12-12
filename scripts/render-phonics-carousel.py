"""Make four original cards, a 2:3 pin and a 9:16 Short from checked artwork/copy."""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont, ImageOps

def render(source, out, font_dir, art_path):
    spec = json.loads(source.read_text())
    if len(spec['slides']) != 4:
        raise ValueError('Supply four cards')
    out.mkdir(parents=True, exist_ok=True)
    art = Image.open(art_path).convert('RGB')
    if min(art.size) < 220:
        raise ValueError('Use a real, sufficiently sharp art crop')
    def font(size, bold=False):
        return ImageFont.truetype(str(font_dir / ('Andika-Bold.ttf' if bold else 'Andika-Regular.ttf')), size)
    hashes = {
        'Andika-Bold.ttf': '3ad43a77a29ea060528be69a9e0e81c9dbbe8dff894a26ae1818d3c472393319',
        'Andika-Regular.ttf': '27484fdc98d0d63f90407f8266e28295f6fb16d2b13c5024df0214f17152919a',
    }
    for name, digest in hashes.items():
        if hashlib.sha256((font_dir / name).read_bytes()).hexdigest() != digest:
            raise ValueError('Use exact Andika 7.000 files')
    def split(text, f, width):
        lines, current = [], ''
        for word in text.split():
            candidate = (current + ' ' + word).strip()
            if f.getlength(candidate) <= width:
                current = candidate
            else:
                if not current or f.getlength(word) > width:
                    raise ValueError('Text exceeds safe width')
                lines.append(current)
                current = word
        return lines+[current]
    def card(data, i, h):
        w = 1080
        im = Image.new('RGB', (w,h), '#fcf4e7')
        d = ImageDraw.Draw(im)
        teal, ink = '#006a62','#162c28'
        d.rounded_rectangle((72,75,1008,189),radius=36,fill=teal)
        d.text((111,132),'Hen & Bea  /  Phonics',font=font(39,True),fill='white',anchor='lm')
        d.text((961,132),f'0{i+1} / 04',font=font(31,True),fill='white',anchor='rm')
        y = 245
        d.text((94,y),data['eyebrow'].upper(),font=font(35,True),fill=teal,anchor='lt')
        y += 72
        title = font(100, True)
        lines = split(data['title'],title,890)
        if len(lines)>2:
            raise ValueError('Headline must fit in two lines')
        for line in lines:
            d.text((94,y),line,font=title,fill=ink,anchor='lt')
            y+=113
        y+=15
        body = font(46)
        lines=split(data['body'],body,890)
        if len(lines)>3:
            raise ValueError('Body must fit in three lines')
        for line in lines:
            d.text((97,y),line,font=body,fill=ink,anchor='lt')
            y+=61
        top = max(y+35,690)
        target = (846,h-top-141)
        if target[1]<280:
            raise ValueError('Not enough room for art')
        scaled = ImageOps.contain(art,target,Image.Resampling.LANCZOS)
        d.rounded_rectangle((94,top,986,h-115),radius=30,fill='#fffdf8',outline='#e2d5be',width=2)
        if data.get('symbol'):
            text = data['symbol']
            symbol = font(120,True)
            if symbol.getlength(text) > 735:
                raise ValueError('Practice symbols exceed the panel')
            d.text((540,(top+h-115)//2),text,font=symbol,fill=teal,anchor='mm')
        else:
            im.paste(scaled,(int((w-scaled.width)/2),int((top+h-115-scaled.height)/2)))
        footer=spec['footer']
        if font(27,True).getlength(footer)>885:
            raise ValueError('Footer exceeds safe width')
        d.text((94,h-66),footer,font=font(27,True),fill=teal,anchor='lm')
        return im
    with tempfile.TemporaryDirectory() as temporary:
        temp = Path(temporary)
        for i,data in enumerate(spec['slides']):
            image=card(data,i,1350)
            image.save(out/f'{i+1:02d}.png',optimize=True)
            image.save(out/f'{i+1:02d}.jpg',quality=92,optimize=True)
            # Keep the CTA and text away from Shorts controls at top/right/bottom.
            tall=Image.new('RGB',(1080,1920),'#e9dfcc')
            inner=ImageOps.contain(card(data,i,1500),(884,1280),Image.Resampling.LANCZOS)
            tall.paste(inner, (34, 237))
            tall.save(temp/f'{i+1:02d}.png')
        pin=card(spec['pin'],0,1620).resize((1000,1500),Image.Resampling.LANCZOS)
        pin.save(out/'pin.png',optimize=True)
        pin.save(out/'pin.jpg',quality=92,optimize=True)
        inputs=[a for i in range(1,5) for a in ('-loop','1','-framerate','30','-t','3.5','-i',str(temp/f'{i:02d}.png'))]
        filt=''.join(f'[{i}:v]setsar=1[v{i}];' for i in range(4))+''.join(f'[v{i}]' for i in range(4))+'concat=n=4:v=1:a=0[v]'
        subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-filter_complex_threads','2',*inputs,'-filter_complex',filt,'-map','[v]','-c:v','libx264','-threads','2','-preset','fast','-crf','21','-pix_fmt','yuv420p','-movflags','+faststart',str(out/'short.mp4')],check=True)
    (out/'caption.txt').write_text(spec['caption']+'\n\n'+spec['destination']+'\n')
    request={k:spec[k] for k in ('title','description','caption','destination')}
    request.update(command='PUBLISH_HEN_BEA_PHONICS_CAROUSEL',requestedAt=datetime.now(timezone.utc).isoformat())
    request['sha256']={name:hashlib.sha256((out/name).read_bytes()).hexdigest() for name in ['01.jpg','02.jpg','03.jpg','04.jpg','pin.jpg','short.mp4']}
    (out/'request.json').write_text(json.dumps(request,ensure_ascii=False,indent=2)+'\n')

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for option in ('spec','art','fonts','out'):
        p.add_argument('--'+option,required=True,type=Path)
    args=p.parse_args()
    render(args.spec,args.out,args.fonts,args.art)
