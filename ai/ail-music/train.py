"""Small symbolic-music baseline trained only on MIDI files supplied in dataset/."""
from __future__ import annotations
import json, os, glob, time
from pathlib import Path
import mido
import torch
from torch import nn
from torch.utils.data import Dataset, DataLoader

ROOT=Path("ai/ail-music"); DATA=ROOT/"dataset"; OUT=ROOT/"output"; ART=Path("artifacts")
OUT.mkdir(parents=True,exist_ok=True); ART.mkdir(exist_ok=True)
torch.manual_seed(42)

def midi_tokens(path):
    mid=mido.MidiFile(path); events=[]
    for track in mid.tracks:
        tick=0
        for msg in track:
            tick += msg.time
            if msg.type in ("note_on","note_off"):
                on=msg.type=="note_on" and msg.velocity>0
                events.append((tick,1 if on else 0,int(msg.note),int(msg.velocity)))
    events.sort(key=lambda x:x[0])
    if not events:return []
    last=0; seq=[]
    for tick,on,pitch,vel in events:
        delta=max(0,min(31,round((tick-last)/max(1,mid.ticks_per_beat/4)))); last=tick
        seq.extend((1+delta,40+pitch,168+(min(7,vel//16) if on else 8)))
    return seq

files=sorted(glob.glob(str(DATA/"**/*.mid"),recursive=True)+glob.glob(str(DATA/"**/*.midi"),recursive=True))
if not files: raise SystemExit("No MIDI dataset. Add licensed .mid/.midi files to ai/ail-music/dataset/.")
seqs=[midi_tokens(p) for p in files]; seqs=[s for s in seqs if len(s)>24]
windows=[]
max_windows=max(2,int(os.getenv("AIL_MUSIC_MAX_WINDOWS","2500")))
for seq in seqs:
    for i in range(0,len(seq)-64,32):
        chunk=seq[i:i+65]
        if len(chunk)==65:
            windows.append(chunk)
            if len(windows)>=max_windows: break
    if len(windows)>=max_windows: break
if len(windows)<2:raise SystemExit("Dataset too small: add enough MIDI material for at least two 65-token windows.")
print(f"Training on {len(files)} MIDI files and {len(windows)} windows",flush=True)

class MusicData(Dataset):
    def __len__(self):return len(windows)
    def __getitem__(self,i):
        return torch.tensor(windows[i][:-1]),torch.tensor(windows[i][1:])

class TinyMusicTransformer(nn.Module):
    def __init__(self):
        super().__init__();self.emb=nn.Embedding(256,128);self.pos=nn.Parameter(torch.zeros(1,64,128))
        layer=nn.TransformerEncoderLayer(128,4,256,batch_first=True,dropout=.1)
        self.enc=nn.TransformerEncoder(layer,3);self.head=nn.Linear(128,256)
    def forward(self,x):
        n=x.size(1);mask=torch.triu(torch.ones(n,n,device=x.device,dtype=torch.bool),diagonal=1)
        return self.head(self.enc(self.emb(x)+self.pos[:,:n],mask=mask))

model=TinyMusicTransformer();opt=torch.optim.AdamW(model.parameters(),lr=2e-4);loss_fn=nn.CrossEntropyLoss()
loader=DataLoader(MusicData(),batch_size=8,shuffle=True)
epochs=max(1,min(30,int(os.getenv("AIL_MUSIC_EPOCHS","8"))));steps=0;started=time.time();history=[]
for epoch in range(epochs):
    model.train();total=0.0
    for x,y in loader:
        opt.zero_grad(set_to_none=True);logits=model(x);loss=loss_fn(logits.reshape(-1,256),y.reshape(-1))
        loss.backward();torch.nn.utils.clip_grad_norm_(model.parameters(),1.0);opt.step()
        total+=loss.item();steps+=1
    avg=total/max(1,len(loader));history.append(avg)
    status={"status":"training","epoch":epoch+1,"epochs":epochs,"progress":round((epoch+1)/epochs*100,1),"steps":steps,"loss":avg,"files":len(files),"windows":len(windows),"elapsed_seconds":round(time.time()-started)}
    (ART/"training-status.json").write_text(json.dumps(status,indent=2),encoding="utf-8")
    torch.save({"model":model.state_dict(),"optimizer":opt.state_dict(),"epoch":epoch+1,"architecture":"TinyMusicTransformer"},OUT/"ail-music-checkpoint.pt")
torch.save(model.state_dict(),OUT/"ail-music-model.pt")
card={"status":"completed","epochs":epochs,"steps":steps,"final_loss":history[-1],"parameters":sum(p.numel() for p in model.parameters()),"dataset_files":len(files),"windows":len(windows),"device":"CPU GitHub Actions runner","architecture":"TinyMusicTransformer","elapsed_seconds":round(time.time()-started),"training_loss":history}
(OUT/"model-card.json").write_text(json.dumps(card,indent=2),encoding="utf-8")
(ART/"training-status.json").write_text(json.dumps({"status":"completed","progress":100,**card},indent=2),encoding="utf-8")
print(json.dumps(card,indent=2))
