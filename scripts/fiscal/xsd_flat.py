import sys, os, json, xml.etree.ElementTree as ET
XS='{http://www.w3.org/2001/XMLSchema}'
def load(dirp):
    st, ct, el, grp = {}, {}, {}, {}
    for f in os.listdir(dirp):
        if not f.endswith('.xsd') or f.startswith('xmldsig'): continue
        r=ET.parse(os.path.join(dirp,f)).getroot()
        for c in r:
            n=c.get('name')
            if c.tag==XS+'simpleType': st[n]=c
            elif c.tag==XS+'complexType': ct[n]=c
            elif c.tag==XS+'element': el[n]=c
            elif c.tag==XS+'group': grp[n]=c
    return st,ct,el,grp
def doc(e):
    d=e.find(XS+'annotation/'+XS+'documentation')
    return ' '.join((d.text or '').split())[:160] if d is not None else ''
def strip(t): return t.split(':')[-1] if t else t
def descsimple(node, st, depth=0):
    r=node.find(XS+'restriction')
    if r is None:
        u=node.find(XS+'union')
        if u is not None: return {'union':u.get('memberTypes')}
        return {}
    base=strip(r.get('base'))
    out={'base':base}
    enums=[e.get('value') for e in r.findall(XS+'enumeration')]
    if enums: out['enum']=enums
    for k in ('pattern','length','minLength','maxLength','totalDigits','fractionDigits','minInclusive','maxInclusive','whiteSpace'):
        v=[e.get('value') for e in r.findall(XS+k)]
        if v: out[k]=v if len(v)>1 else v[0]
    if base in st and depth<5:
        out['base_def']=descsimple(st[base],st,depth+1)
    return out
def typedesc(tname, st):
    t=strip(tname)
    if t in st: return {'type':t,'def':descsimple(st[t],st)}
    return {'type':t}
rows={}
def walk(node, path, ctx, st, ct, el, grp, seen):
    for c in node:
        tag=c.tag.replace(XS,'')
        if tag in ('sequence','choice','all'):
            mo=c.get('minOccurs','1'); mx=c.get('maxOccurs','1')
            sub=ctx+[f'{tag}[{mo}..{mx}]'] if tag=='choice' or mo!='1' or mx!='1' else ctx
            walk(c, path, sub, st, ct, el, grp, seen)
        elif tag=='group':
            g=grp.get(strip(c.get('ref')))
            if g is not None: walk(g, path, ctx, st, ct, el, grp, seen)
        elif tag=='element':
            name=c.get('name') or strip(c.get('ref'))
            p=path+'/'+name
            if p in rows: p=p+'#2'
            row={'min':c.get('minOccurs','1'),'max':c.get('maxOccurs','1'),'ctx':' '.join(ctx),'doc':doc(c)}
            t=c.get('type')
            if c.get('ref') and strip(c.get('ref')) in el:
                row['ref']=strip(c.get('ref'))
            cplx=None
            if t:
                if strip(t) in ct: row['type']=strip(t); cplx=ct[strip(t)]
                else: row.update(typedesc(t, st))
            else:
                s=c.find(XS+'simpleType'); x=c.find(XS+'complexType')
                if s is not None: row['type']='(inline)'; row['def']=descsimple(s,st)
                elif x is not None: row['type']='(grupo)'; cplx=x
            rows[p]=row
            if cplx is not None:
                key=(p.count('/'), row.get('type'))
                if p.count('/')<14: walk(cplx, p, [], st, ct, el, grp, seen)
        elif tag=='attribute':
            p=path+'/@'+c.get('name')
            row={'min':'1' if c.get('use')=='required' else '0','max':'1','ctx':'atributo','doc':doc(c)}
            if c.get('type'): row.update(typedesc(c.get('type'),st))
            else:
                s=c.find(XS+'simpleType')
                if s is not None: row['type']='(inline)'; row['def']=descsimple(s,st)
            rows[p]=row
        elif tag in ('complexType','complexContent','simpleContent','extension','restriction'):
            if c.get('base') and strip(c.get('base')) in ct: walk(ct[strip(c.get('base'))], path, ctx, st, ct, el, grp, seen)
            walk(c, path, ctx, st, ct, el, grp, seen)
st,ct,el,grp=load(sys.argv[1])
root=sys.argv[2] if len(sys.argv)>2 else 'TNFe'
walk(ct[root], root, [], st, ct, el, grp, set())
json.dump(rows, sys.stdout, ensure_ascii=False, indent=0)
