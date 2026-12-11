import React, {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {CalendarDays, ChevronLeft, ChevronRight} from 'lucide-react';

const monthFormatter = new Intl.DateTimeFormat('es-MX', {month: 'long', year: 'numeric'});
const dateFormatter = new Intl.DateTimeFormat('es-MX', {day: '2-digit', month: 'long', year: 'numeric'});
const weekdays = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3]) ? date : null;
}

function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function DateField({label, value, onChange, autoOpen = false, onClose}) {
  const id = useId();
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);
  const selected = parseDate(value);
  const [open, setOpen] = useState(autoOpen);
  const [month, setMonth] = useState(() => {
    const date = parseDate(value) || new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const [position, setPosition] = useState({top: 0, left: 0});

  function updatePosition() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(304, window.innerWidth - 24);
    const height = 358;
    const below = window.innerHeight - rect.bottom >= height + 12 || rect.top < height + 12;
    setPosition({top: Math.max(8, below ? Math.min(rect.bottom + 6, window.innerHeight - height - 8) : rect.top - height - 6),
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), width});
  }

  function closeCalendar() {
    setOpen(false);
    onClose?.();
  }

  function showCalendar() {
    if (!open) {
      const date = selected || new Date();
      setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
    }
    if (open) closeCalendar(); else setOpen(true);
  }

  useLayoutEffect(() => {if (open) updatePosition();}, [open, month]);
  useEffect(() => {
    if (!open) return;
    const outside = event => {
      if (!triggerRef.current?.contains(event.target) && !popoverRef.current?.contains(event.target)) closeCalendar();
    };
    const escape = event => {if (event.key === 'Escape') {closeCalendar(); triggerRef.current?.focus();}};
    const reposition = () => updatePosition();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open]);

  const firstDay = (month.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = isoDate(new Date());
  const choose = date => {onChange(isoDate(date)); closeCalendar(); triggerRef.current?.focus();};
  const moveMonth = amount => setMonth(new Date(month.getFullYear(), month.getMonth() + amount, 1));

  return <div className="date-field">
    <span className="date-field-label" id={id}>{label}</span>
    <button ref={triggerRef} className={`date-field-trigger${open ? ' is-open' : ''}`} type="button" aria-labelledby={id} aria-haspopup="dialog" aria-expanded={open} onClick={showCalendar}>
      <span className={selected ? '' : 'date-field-placeholder'}>{selected ? dateFormatter.format(selected) : 'Seleccionar fecha'}</span>
      <CalendarDays size={17} aria-hidden="true"/>
    </button>
    {open && createPortal(<div ref={popoverRef} className="date-calendar" role="dialog" aria-label={`Elegir ${label.toLowerCase()}`} style={position}>
      <div className="date-calendar-header">
        <button type="button" aria-label="Mes anterior" onClick={() => moveMonth(-1)}><ChevronLeft size={18}/></button>
        <strong>{monthFormatter.format(month)}</strong>
        <button type="button" aria-label="Mes siguiente" onClick={() => moveMonth(1)}><ChevronRight size={18}/></button>
      </div>
      <div className="date-calendar-grid">
        {weekdays.map((day, index) => <span className="date-calendar-weekday" key={index} aria-hidden="true">{day}</span>)}
        {Array.from({length: firstDay}, (_, index) => <span key={`blank-${index}`}/>)}
        {Array.from({length: daysInMonth}, (_, index) => {
          const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
          const iso = isoDate(date);
          return <button type="button" key={iso} className={`${value === iso ? 'is-selected ' : ''}${today === iso ? 'is-today' : ''}`} aria-label={dateFormatter.format(date)} aria-pressed={value === iso} onClick={() => choose(date)}>{index + 1}</button>;
        })}
      </div>
      <div className="date-calendar-footer">
        <button type="button" onClick={() => {onChange(''); closeCalendar(); triggerRef.current?.focus();}}>Borrar</button>
        <button type="button" onClick={() => choose(new Date())}>Hoy</button>
      </div>
    </div>, document.body)}
  </div>;
}
