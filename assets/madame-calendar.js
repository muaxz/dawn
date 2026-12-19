if (!customElements.get('madame-calendar')) customElements.define('madame-calendar', class extends HTMLElement {
  connectedCallback() {
    if (this.ready) return;
    this.ready = true;
    const el = s => this.querySelector(s);
    const form = el('form'), fields = el('fieldset'), status = el('.mb-status'), error = el('[role="alert"]');
    const days = el('.mb-days'), slots = el('.mb-slots'), details = el('.mb-details');
    const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Toronto'}).format(new Date());
    const date = s => new Date(s+'T12:00:00Z');
    const shift = (s,n) => new Date(+date(s)+n*86400000).toISOString().slice(0,10);
    const show = (s,options) => date(s).toLocaleDateString('en-US',{...options,timeZone:'UTC'});
    const label = s => show(s,{weekday:'short',month:'long',day:'numeric'});
    const month = s => s.slice(0,7)+'-01';
    const move = (s,n) => new Date(Date.UTC(date(s).getUTCFullYear(),date(s).getUTCMonth()+n,1)).toISOString().slice(0,10);
    const last = shift(today,90);
    const closed = s => s<today || s>last || date(s).getUTCDay()===2;
    const time = s => (+s.slice(0,2)%12 || 12)+':30 '+(s<'12:00'?'AM':'PM');
    let day = closed(today)?shift(today,1):today, view=month(day), slot='', generation=0, sending=false;
    const request = (s,payload) => fetch(this.dataset.endpoint+'?date='+s,{
      method:payload?'POST':'GET',headers:{Authorization:'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlyaHpycnJvcXBwcWxlbWNuZXhlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1NTQ2NjUsImV4cCI6MjExMzEzMDY2NX0.6kp3jONb49kYwjuV-KXzZWUH6QiVj9UnCjtKjBDapwA','Content-Type':'application/json'},
      body:payload?JSON.stringify(payload):undefined,cache:'no-store',signal:AbortSignal.timeout(15000)
    });
    function button(container,text,disabled,active,action) {
      const b=document.createElement('button');
      b.type='button'; b.textContent=text; b.disabled=disabled;
      b.setAttribute('aria-pressed',String(active)); b.onclick=action;
      container.append(b); return b;
    }
    function select(value){
      slot=value; details.hidden=!slot;
      el('.mb-summary').textContent=slot?el('select').value+' / '+label(day)+' at '+time(slot)+' (Ottawa) / 1 hour':'';
      for(const b of slots.children) b.setAttribute('aria-pressed',String(b.dataset.slot===slot));
    }
    this.chooseService = service => { el('select').value=service; select(slot); };
    el('select').onchange=()=>select(slot);
    async function refresh(background=false){
      if(sending) return;
      const id=++generation;
      if(!background){slots.replaceChildren();status.textContent='Checking times...';}
      try {
        const r=await request(day);
        if(!r.ok) throw Error();
        const {slots:list}=await r.json();
        if(id!==generation) return;
        if(slot && !list.some(x=>x.slot===slot && x.available)){
          select(''); error.textContent='This time is no longer available. Please choose another.';
        }
        const focus=slots.contains(document.activeElement)?document.activeElement.dataset.slot:null;
        slots.replaceChildren();
        status.textContent=list.some(x=>x.available)?'Choose a start time':'No openings. Please choose another day.';
        for(const x of list){
          const b=button(slots,time(x.slot),!x.available,x.slot===slot,()=>select(x.slot));
          b.dataset.slot=x.slot;
          if(!x.available)b.setAttribute('aria-label',time(x.slot)+' unavailable');
          if(focus===x.slot)b.focus({preventScroll:true});
        }
      }catch{
        if(id!==generation)return;
        status.textContent='Could not check times. ';
        slots.replaceChildren(); select('');
        button(slots,'Retry',false,false,()=>refresh());
      }
    }
    function render(){
      el('.mb-month strong').textContent=show(view,{month:'long',year:'numeric'});
      el('[data-prev]').disabled=view<=month(today); el('[data-next]').disabled=view>=month(last);
      days.replaceChildren();
      for(const name of ['Su','Mo','Tu','We','Th','Fr','Sa']){
        const span=document.createElement('span');span.textContent=name;days.append(span);
      }
      for(let i=0;i<date(view).getUTCDay();i++)days.append(document.createElement('span'));
      for(let s=view;month(s)===view;s=shift(s,1)){
        const b=button(days,+s.slice(-2),closed(s),day===s,()=>{
          day=s; error.textContent=''; select(''); render(); el('.mb-days [aria-pressed=true]').focus({preventScroll:true}); refresh();
        });
        b.setAttribute('aria-label',label(s));
      }
      el('h3').textContent=label(day);
    }
    function navigate(n){
      view=move(view,n);day=view<today?today:view;
      if(closed(day))day=shift(day,1);
      if(day>last){day=last;if(closed(day))day=shift(day,-1);view=month(day);}
      select('');render();refresh();
    }
    el('[data-prev]').onclick=()=>navigate(-1);el('[data-next]').onclick=()=>navigate(1);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!slot || sending)return;
      const data=Object.fromEntries(new FormData(form));
      sending=true; generation++; fields.disabled=true;error.textContent='Reserving your appointment...';
      try{
        const r=await request(day,{...data,slot});
        if(r.status===201){
          const {ref,emailed}=await r.json();
          clearInterval(this.timer);
          fields.hidden=true;
          error.textContent='';
          const receipt=el('.mb-receipt');
          el('[data-service-name]').textContent=data.service;
          el('[data-month]').textContent=show(day,{month:'short'});
          el('[data-day]').textContent=date(day).getUTCDate();
          el('[data-date]').textContent=show(day,{weekday:'long',month:'long',day:'numeric',year:'numeric'});
          el('[data-time]').textContent=time(slot)+' Ottawa time \u00b7 1 hour';
          el('[data-ref]').textContent=ref;
          el('[data-sent]').hidden=!emailed;
          el('[data-unsent]').hidden=!!emailed;
          receipt.hidden=false;
          receipt.focus({preventScroll:true});
          receipt.scrollIntoView({block:'start'});
          return;
        }
        sending=false;fields.disabled=false;
        if(r.status===409){select('');error.textContent='That time was just taken. Choose another time.';await refresh();}
        else if(r.status===429)error.textContent='Too many requests. Please call the boutique.';
        else if(r.status===400)error.textContent='Please check your name and email.';
        else throw Error();
      }catch{
        sending=false;fields.disabled=false;
        error.textContent='We could not verify the reservation. Please call 343-597-1810 before trying again.';
      }
      error.focus();
    };
    const token=location.hash.match(/^#manage-visit=([a-f0-9]{64})$/)?.[1];
    const management=el('.mb-manage');
    let visit;
    async function manage(operation){
      if(sending)return;
      sending=true;generation++;fields.disabled=true;
      error.textContent='Checking appointment...';
      try{
        const r=await request(day,{operation,token,revision:visit?.revision,slot});
        const data=await r.json();
        if(data.error==='unavailable'){
          sending=false;fields.disabled=false;select('');
          error.textContent='That time is unavailable. Your original appointment is unchanged.';
          await refresh();return;
        }
        if(!r.ok){
          const errors={
            cancelled:'This appointment has already been cancelled.',
            late:'Changes require 24 hours of notice. Please call 343-597-1810.',
            stale:'Your appointment changed. Reopen the email link to see the current details.',
            invalid:'This link is invalid. Please call 343-597-1810.'
          };
          if(!errors[data.error])throw Error();
          fields.hidden=true;error.textContent=errors[data.error];return;
        }
        visit=data;
        if(operation==='cancel'){
          fields.hidden=true;
          error.textContent='Appointment cancelled. Reference '+visit.ref+'.';
          return;
        }
        const deadline=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',dateStyle:'long',timeStyle:'short'}).format(new Date(visit.deadline));
        el('.mb-current').textContent=visit.service+' / '+label(visit.day)+' at '+time(visit.slot)+' (Ottawa) / Reference '+visit.ref;
        el('.mb-cutoff').textContent=visit.allowed?'Cancel or reschedule by '+deadline+' Ottawa time.':'The 24-hour cutoff has passed. Please call 343-597-1810 for assistance.';
        el('.mb-actions').hidden=!visit.allowed;
        el('.mb-confirm').hidden=true;
        el('.mb-layout').hidden=true;
        management.hidden=false;
        select('');
        error.textContent=operation==='move'?'Your new time is confirmed.':'';
        fields.disabled=false;sending=false;
      }catch{
        fields.hidden=true;
        error.textContent='We could not verify your appointment. Reopen the original link or call 343-597-1810.';
      }finally{if(error.textContent)error.focus();}
    }
    if(token){
      history.replaceState(null,'',location.pathname+location.search);
      this.chooseService=()=>this.scrollIntoView();
      el('legend').textContent='Manage appointment';
      el('select').closest('label').hidden=true;
      el('.mb-layout').hidden=true;
      el('.mb-details').querySelectorAll('input,textarea').forEach(f=>{f.disabled=true;f.closest('label').hidden=true;});
      el('[type=submit]').textContent='Confirm new time';
      el('[data-cancel]').onclick=()=>{
        el('.mb-layout').hidden=true;select('');
        el('.mb-confirm').hidden=false;el('.mb-actions').hidden=true;
        el('[data-keep]').focus();
      };
      el('[data-keep]').onclick=()=>{
        el('.mb-confirm').hidden=true;el('.mb-actions').hidden=false;el('[data-cancel]').focus();
      };
      el('[data-yes]').onclick=()=>manage('cancel');
      el('[data-move]').onclick=()=>{
        el('.mb-layout').hidden=false;
        el('select').value=visit.service;
        day=visit.day;view=month(day);select('');render();refresh();
        el('.mb-layout').scrollIntoView({block:'nearest'});
      };
      form.onsubmit=e=>{e.preventDefault();if(slot&&!details.hidden)manage('move');};
      this.scrollIntoView({block:'start'});
      manage('view');
      return;
    }
    fields.disabled=false;render();refresh();
    this.timer=setInterval(()=>{if(!document.hidden)refresh(true);},30000);
  }
  disconnectedCallback(){clearInterval(this.timer);}
});
