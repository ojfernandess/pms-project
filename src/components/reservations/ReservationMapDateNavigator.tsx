import { useCallback, useEffect, useMemo, useState } from "react";
import { addDays, format, isValid, parse, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarIcon, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { reservationMapCalendarYearBounds } from "@/lib/reservationMapViewport";

const VIEW_DAY_OPTIONS = [7, 15, 30] as const;

function formatMapTriggerDate(date: Date): string {
  const month = format(date, "MMM", { locale: ptBR }).replace(/\./g, "").toLowerCase();
  return `${format(date, "dd")} ${month}. ${format(date, "yyyy")}`;
}

function formatMapInputDate(date: Date): string {
  return format(date, "dd/MM/yyyy");
}

function parseManualMapDate(text: string): Date | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  for (const pattern of ["dd/MM/yyyy", "d/M/yyyy", "dd-MM-yyyy", "d-M-yyyy"]) {
    const parsed = parse(trimmed, pattern, new Date());
    if (isValid(parsed)) return startOfDay(parsed);
  }
  return null;
}

export type ReservationMapDateNavigatorProps = {
  startDate: Date;
  onStartDateChange: (date: Date) => void;
  viewDays: number;
  onViewDaysChange: (days: number) => void;
  className?: string;
};

export function ReservationMapDateNavigator({
  startDate,
  onStartDateChange,
  viewDays,
  onViewDaysChange,
  className,
}: ReservationMapDateNavigatorProps) {
  const yearBounds = useMemo(() => reservationMapCalendarYearBounds(), []);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(startDate);
  const [inputValue, setInputValue] = useState(() => formatMapInputDate(startDate));
  const [inputFocused, setInputFocused] = useState(false);

  useEffect(() => {
    if (!inputFocused) {
      setInputValue(formatMapInputDate(startDate));
    }
  }, [startDate, inputFocused]);

  useEffect(() => {
    if (popoverOpen) setPickerMonth(startDate);
  }, [popoverOpen, startDate]);

  const commitManualDate = useCallback(() => {
    const parsed = parseManualMapDate(inputValue);
    if (parsed) {
      onStartDateChange(parsed);
      setInputValue(formatMapInputDate(parsed));
    } else {
      setInputValue(formatMapInputDate(startDate));
    }
    setInputFocused(false);
  }, [inputValue, onStartDateChange, startDate]);

  const goToToday = useCallback(() => {
    const d = startOfDay(new Date());
    onStartDateChange(d);
    setPickerMonth(d);
    setInputValue(formatMapInputDate(d));
    setPopoverOpen(false);
  }, [onStartDateChange]);

  const handleSelectDate = useCallback(
    (date: Date | undefined) => {
      if (!date) return;
      const d = startOfDay(date);
      onStartDateChange(d);
      setInputValue(formatMapInputDate(d));
      setPopoverOpen(false);
    },
    [onStartDateChange],
  );

  const viewDaySelectItems = useMemo(() => {
    const set = new Set<number>([...VIEW_DAY_OPTIONS]);
    if (!set.has(viewDays)) set.add(viewDays);
    return [...set].sort((a, b) => a - b);
  }, [viewDays]);

  return (
    <div className={cn("flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5", className)}>
      <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
        <div className="flex h-10 w-full sm:w-[min(100%,240px)] items-center rounded-xl border border-slate-200 bg-white shadow-sm transition-colors focus-within:border-blue-300 focus-within:ring-2 focus-within:ring-blue-100">
          <CalendarIcon className="ml-3 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label="Data inicial do mapa"
            placeholder="dd/mm/aaaa"
            className="min-w-0 flex-1 bg-transparent px-2 text-sm text-slate-800 outline-none placeholder:text-slate-400"
            value={inputFocused ? inputValue : formatMapTriggerDate(startDate)}
            onFocus={() => {
              setInputFocused(true);
              setInputValue(formatMapInputDate(startDate));
            }}
            onChange={(e) => setInputValue(e.target.value)}
            onBlur={commitManualDate}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitManualDate();
              }
              if (e.key === "Escape") {
                setInputValue(formatMapInputDate(startDate));
                setInputFocused(false);
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-r-xl border-l border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
              aria-label="Abrir calendário"
            >
              <ChevronDown className={cn("h-4 w-4 transition-transform", popoverOpen && "rotate-180")} />
            </button>
          </PopoverTrigger>
        </div>

        <PopoverContent
          className="w-[min(calc(100vw-2rem),320px)] rounded-xl border border-slate-200 p-0 shadow-lg"
          align="start"
          sideOffset={8}
        >
          <div className="border-b border-slate-100 px-3 pt-3 pb-2">
            <Calendar
              mode="single"
              selected={startDate}
              month={pickerMonth}
              onMonthChange={setPickerMonth}
              onSelect={handleSelectDate}
              initialFocus
              showOutsideDays
              captionLayout="dropdown-buttons"
              fromYear={yearBounds.fromYear}
              toYear={yearBounds.toYear}
              locale={ptBR}
              className="p-0"
              classNames={{
                months: "flex flex-col",
                month: "space-y-2 w-full",
                caption: "flex items-center gap-2 mb-1 relative px-0.5",
                caption_label: "hidden",
                caption_dropdowns: "flex flex-1 items-center gap-1.5",
                dropdown:
                  "h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-sm font-medium text-slate-800 capitalize focus:outline-none focus:ring-2 focus:ring-blue-100",
                dropdown_month: "capitalize",
                nav: "flex items-center gap-1 shrink-0",
                nav_button:
                  "h-8 w-8 rounded-lg border border-slate-200 bg-white p-0 opacity-100 shadow-none hover:bg-slate-50",
                nav_button_previous: "static",
                nav_button_next: "static",
                table: "w-full border-collapse",
                head_row: "flex",
                head_cell: "w-10 text-[10px] font-semibold uppercase tracking-wide text-slate-400",
                row: "mt-1 flex w-full",
                cell: "relative p-0 text-center text-sm focus-within:z-10 [&:has([aria-selected])]:bg-transparent",
                day: cn(
                  "h-10 w-10 rounded-lg p-0 font-medium text-slate-700",
                  "hover:bg-slate-100 aria-selected:hover:bg-blue-600",
                ),
                day_selected:
                  "bg-blue-600 text-white hover:bg-blue-600 hover:text-white focus:bg-blue-600 focus:text-white",
                day_today:
                  "font-semibold text-blue-800 ring-2 ring-inset ring-blue-200/80 bg-blue-50/50 aria-selected:bg-blue-600 aria-selected:text-white aria-selected:ring-0",
                day_outside: "text-slate-300 opacity-100 aria-selected:text-white",
                day_disabled: "text-slate-300 opacity-50",
              }}
            />
          </div>

          <div className="flex flex-col gap-2 border-b border-slate-100 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">
              Data selecionada:{" "}
              <span className="font-medium text-slate-700">{formatMapInputDate(startDate)}</span>
            </p>
            <span className="inline-flex w-fit items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
              {viewDays} dias
            </span>
          </div>

          <div className="p-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 w-full justify-center text-sm font-medium text-blue-700 hover:bg-blue-50 hover:text-blue-800"
              onClick={goToToday}
            >
              Ir para hoje
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      <div className="flex items-center gap-1.5 sm:gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 px-3 rounded-xl border-slate-200 bg-white text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50"
          onClick={goToToday}
        >
          Hoje
        </Button>

        <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-10 w-10 shrink-0 rounded-none border-0 text-slate-600 hover:bg-slate-50"
            aria-label="Período anterior"
            onClick={() => onStartDateChange(startOfDay(addDays(startDate, -viewDays)))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="w-px bg-slate-200" aria-hidden />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-10 w-10 shrink-0 rounded-none border-0 text-slate-600 hover:bg-slate-50"
            aria-label="Próximo período"
            onClick={() => onStartDateChange(startOfDay(addDays(startDate, viewDays)))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <Select value={String(viewDays)} onValueChange={(v) => onViewDaysChange(Number(v))}>
          <SelectTrigger className="h-10 w-full sm:w-[108px] rounded-xl border-slate-200 bg-white text-xs shadow-sm">
            <SelectValue placeholder="Período" />
          </SelectTrigger>
          <SelectContent>
            {viewDaySelectItems.map((days) => (
              <SelectItem key={days} value={String(days)}>
                {days} dias
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}