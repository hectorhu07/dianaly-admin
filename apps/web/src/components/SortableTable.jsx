'use client';
import React, {useState} from 'react';

function cellText(value) {
  if(value==null || typeof value==='boolean')return '';
  if(Array.isArray(value))return value.map(cellText).join(' ');
  if(React.isValidElement(value))return cellText(value.props.children);
  return String(value);
}

function sortableValue(value) {
  const text=cellText(value).trim();
  const date=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:,?\s+(\d{1,2}):(\d{2}))?/);
  if(date){
    const year=Number(date[3])+(date[3].length===2?2000:0);
    const meridiem=text.slice(date[0].length).replace(/\s|\./g,'').toLowerCase();
    let hour=Number(date[4]||0);
    if(meridiem.startsWith('pm')&&hour<12)hour+=12;
    if(meridiem.startsWith('am')&&hour===12)hour=0;
    return {type:'number',value:new Date(year,Number(date[2])-1,Number(date[1]),hour,Number(date[5]||0)).getTime()};
  }
  if(/^\d{4}-\d{2}-\d{2}$/.test(text))return {type:'number',value:Date.parse(text)};
  const numeric=text.replace(/[\s$,%]/g,'');
  if(/^[+−-]?\d+(?:\.\d+)?(?:pzas?\.?|unidades?|artículos?)?$/i.test(numeric)){
    const value=Number.parseFloat(numeric.replace('−','-'));
    if(Number.isFinite(value))return {type:'number',value};
  }
  return {type:'text',value:text};
}

export default function SortableTable({children,...props}) {
  const [sort,setSort]=useState(null);
  const sections=React.Children.toArray(children);
  const header=sections.find(child=>child.type==='thead');
  const body=sections.find(child=>child.type==='tbody');
  if(!header||!body)return <table {...props}>{children}</table>;

  const headerRows=React.Children.toArray(header.props.children);
  const firstHeaderRow=headerRows[0];
  const headers=React.Children.toArray(firstHeaderRow?.props.children);
  const toggle=index=>setSort(current=>({index,direction:current?.index===index&&current.direction==='desc'?'asc':'desc'}));
  const sortedHeader=React.cloneElement(firstHeaderRow,{},headers.map((th,index)=>{
    const title=cellText(th.props.children).trim();
    if(!title||title.toLocaleUpperCase('es-MX')==='ACCIONES')return th;
    const active=sort?.index===index;
    return React.cloneElement(th,{
      className:[th.props.className,'sortable-table-header'].filter(Boolean).join(' '),
      tabIndex:0,
      role:'columnheader',
      'aria-sort':active?(sort.direction==='desc'?'descending':'ascending'):'none',
      title:`Ordenar ${title} de mayor a menor`,
      onClick:()=>toggle(index),
      onKeyDown:event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();toggle(index);}}
    },<>{th.props.children}<span className="sort-indicator" aria-hidden="true">{active?(sort.direction==='desc'?'↓':'↑'):'↕'}</span></>);
  }));
  const sortedHead=React.cloneElement(header,{},[sortedHeader,...headerRows.slice(1)]);
  const rows=React.Children.toArray(body.props.children);
  const ordinary=rows.filter(row=>row?.type==='tr'&&row.props.className!=='report-total-row'&&!React.Children.toArray(row.props.children).some(cell=>cell?.props?.className==='empty-table'));
  const ordinarySet=new Set(ordinary);
  const pinned=rows.filter(row=>!ordinarySet.has(row));
  let orderedRows=ordinary;
  if(sort){
    // Compute each cell's sort value once instead of on every comparison.
    const collator=new Intl.Collator('es-MX',{numeric:true,sensitivity:'base'});
    const direction=sort.direction==='desc'?-1:1;
    orderedRows=ordinary.map(row=>({row,key:sortableValue(React.Children.toArray(row.props.children)[sort.index]?.props?.children)}))
      .sort((left,right)=>{
        const a=left.key,b=right.key;
        const comparison=a.type==='number'&&b.type==='number'?a.value-b.value:collator.compare(String(a.value),String(b.value));
        return direction*comparison;
      })
      .map(entry=>entry.row);
  }
  const sortedBody=React.cloneElement(body,{},[...orderedRows,...pinned]);
  return <table {...props}>{sections.map(section=>section===header?sortedHead:section===body?sortedBody:section)}</table>;
}
