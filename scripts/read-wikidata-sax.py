"""Independent SAX reader for the SPARQL XML result exported by Wikidata."""
import json
import sys
import xml.sax
from xml.sax.handler import ContentHandler,feature_namespaces

SPARQL="http://www.w3.org/2005/sparql-results#"
class Reader(ContentHandler):
    def __init__(self):
        self.record=None
        self.binding=None
        self.term=None
        self.buffer=[]
        self.saw_root=False
    def startElementNS(self,name,qname,attrs):
        ns,tag=name
        if ns!=SPARQL:return
        if tag=="sparql":self.saw_root=True
        if tag=="result": self.record={}
        elif tag=="binding" and self.record is not None:
            self.binding=attrs.getValue((None,"name"))
        elif self.binding and tag in ("uri","literal","bnode"):
            self.term={"type":tag}
            for (uri,key),value in attrs.items():
                self.term["{"+uri+"}"+key if uri else key]=value
            self.buffer=[]
    def characters(self,content):
        if self.term is not None:self.buffer.append(content)
    def endElementNS(self,name,qname):
        ns,tag=name
        if ns!=SPARQL:return
        if self.binding and self.term and tag in ("uri","literal","bnode"):
            self.record[self.binding]="".join(self.buffer)
            self.record[self.binding+"_term"]=self.term
            self.term=None
        elif tag=="binding":self.binding=None
        elif tag=="result":
            print(json.dumps(self.record,ensure_ascii=False,separators=(",",":")))
            self.record=None
    def endDocument(self):
        if not self.saw_root:raise ValueError("Not a SPARQL XML result")

if __name__=="__main__":
    p=xml.sax.make_parser()
    p.setFeature(feature_namespaces,True)
    p.setContentHandler(Reader())
    p.parse(sys.argv[1])
