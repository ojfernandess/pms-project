import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addDays,
  format,
  setMonth,
  setYear,
  startOfDay,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import type { CaptionProps } from "react-day-picker";
import { useNavigation } from "react-day-picker";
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
  const month = format(date, "MMM", { locale: ptBR });
  return `${format(date, "dd")} de ${month} de ${format(date, "yyyy")}`;
}

function formatShortDate(date: Date): string {
  return format(date, "dd/MM/yyyy");
}

function capitalizeMonthLabel(displayMonth: Date): string {
  const label = format(displayMonth, "MMMM yyyy", { locale: ptBR });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

type MapPickerCaptionProps = CaptionProps & {
  yearFrom: number;
  yearTo: number;
};

function MapPickerCaption({ displayMonth, yearFrom, yearTo }: MapPickerCaptionProps) {
  const { goToMonth, previousMonth, nextMonth } = useNavigation();
  const [periodOpen, setPeriodOpen] = useState(false);

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = yearFrom; y <= yearTo; y++) list.push(y);
    return list;
  }, [yearFrom, yearTo]);

  const months = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        value: i,
        label: format(setMonth(new Date(2020, 0, 1), i), "MMMM", { locale: ptBR }),
      })),
    [],
  );

  return (
    <div className="mb-2 flex items-center justify-between gap-1 px-0.5">
      <button
        type="button"
        disabled={!previousMonth}
        onClick={() => previousMonth && goToMonth(previousMonth)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40"
        aria-label="Mês anterior"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>

      <Popover open={periodOpen} onOpenChange={setPeriodOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <span className="truncate capitalize">{capitalizeMonthLabel(displayMonth)}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-3" align="center" sideOffset={4}>
          <div className="flex gap-2">
            <Select
              value={String(displayMonth.getMonth())}
              onValueChange={(m) => {
                goToMonth(setMonth(displayMonth, Number(m)));
              }}
            >
              <SelectTrigger className="h-9 w-[130px] capitalize">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {months.map((m) => (
                  <SelectItem key={m.value} value={String(m.value)} className="capitalize">
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={String(displayMonth.getFullYear())}
              onValueChange={(y) => {
                goToMonth(setYear(displayMonth, Number(y)));
              }}
            >
              <SelectTrigger className="h-9 w-[100px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                {years.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </PopoverContent>
      </Popover>

      <button
        type="button"
        disabled={!nextMonth}
        onClick={() => nextMonth && goToMonth(nextMonth)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40"
        aria-label="Próximo mês"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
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
  const today = useMemo(() => startOfDay(new Date()), []);

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(startDate);
  const [draftDate, setDraftDate] = useState(startDate);

  useEffect(() => {
    if (popoverOpen) {
      setDraftDate(startDate);
      setPickerMonth(startDate);
    }
  }, [popoverOpen, startDate]);

  const goToToday = useCallback(() => {
    const d = startOfDay(new Date());
    onStartDateChange(d);
    setPopoverOpen(false);
  }, [onStartDateChange]);

  const pickTodayInPopover = useCallback(() => {
    const d = startOfDay(new Date());
    setDraftDate(d);
    setPickerMonth(d);
  }, []);

  const applyDraft = useCallback(() => {
    onStartDateChange(startOfDay(draftDate));
    setPopoverOpen(false);
  }, [draftDate, onStartDateChange]);

  const captionComponent = useCallback(
    (props: CaptionProps) => (
      <MapPickerCaption {...props} yearFrom={yearBounds.fromYear} yearTo={yearBounds.toYear} />
    ),
    [yearBounds.fromYear, yearBounds.toYear],
  );

  return (
    <div
      className={cn(
        "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end",
        className,
      )}
    >
      <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="h-10 w-full justify-start gap-2 rounded-xl border-slate-200 bg-white px-3 text-left font-normal shadow-sm hover:bg-slate-50 sm:w-auto sm:min-w-[220px]"
          >
            <CalendarIcon className="h-4 w-4 shrink-0 text-blue-600" aria-hidden />
            <span className="flex-1 truncate text-sm text-slate-800">{formatMapTriggerDate(startDate)}</span>
            <ChevronDown
              className={cn("h-4 w-4 shrink-0 text-slate-500 transition-transform", popoverOpen && "rotate-180")}
            />
          </Button>
        </PopoverTrigger>

        <PopoverContent
          className="w-[min(calc(100vw-2rem),328px)] rounded-2xl border border-slate-200 p-0 shadow-xl"
          align="start"
          sideOffset={8}
        >
          <div className="px-4 pt-4 pb-2">
            <Calendar
              mode="single"
              selected={draftDate}
              month={pickerMonth}
              onMonthChange={setPickerMonth}
              onSelect={(date) => date && setDraftDate(startOfDay(date))}
              showOutsideDays
              locale={ptBR}
              className="p-0"
              components={{ Caption: captionComponent }}
              classNames={{
                months: "flex w-full flex-col",
                month: "w-full space-y-1",
                caption: "relative",
                caption_label: "hidden",
                nav: "hidden",
                table: "w-full border-collapse",
                head_row: "flex mb-1",
                head_cell:
                  "w-10 text-center text-[11px] font-medium capitalize text-slate-400 first:rounded-l-md last:rounded-r-md",
                row: "mt-0.5 flex w-full",
                cell: "relative p-0 text-center text-sm focus-within:z-10 [&:has([aria-selected])]:bg-transparent",
                day: cn(
                  "h-10 w-10 rounded-xl p-0 font-medium text-slate-800",
                  "hover:bg-slate-100 aria-selected:hover:bg-blue-600",
                ),
                day_selected:
                  "bg-blue-600 text-white shadow-sm hover:bg-blue-600 hover:text-white focus:bg-blue-600 focus:text-white",
                day_today:
                  "font-semibold text-blue-700 aria-selected:bg-blue-600 aria-selected:text-white",
                day_outside: "text-slate-300 opacity-100 aria-selected:bg-blue-600 aria-selected:text-white",
                day_disabled: "text-slate-300 opacity-50",
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
            <button
              type="button"
              onClick={pickTodayInPopover}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:text-blue-700"
            >
              <CalendarIcon className="h-4 w-4 shrink-0" />
              <span>
                Hoje • {formatShortDate(today)}
              </span>
            </button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 rounded-lg border-blue-600 px-4 text-sm font-semibold text-blue-600 hover:bg-blue-50 hover:text-blue-700"
              onClick={applyDraft}
            >
              Aplicar
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-10 gap-2 rounded-xl border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
          onClick={goToToday}
        >
          <CalendarIcon className="h-4 w-4 text-slate-500" />
          Hoje
        </Button>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-10 w-10 rounded-xl border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50"
          aria-label="Período anterior"
          onClick={() => onStartDateChange(startOfDay(addDays(startDate, -viewDays)))}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-10 w-10 rounded-xl border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50"
          aria-label="Próximo período"
          onClick={() => onStartDateChange(startOfDay(addDays(startDate, viewDays)))}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>

        <div
          className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-slate-100/90 p-1 shadow-sm"
          role="group"
          aria-label="Dias visíveis no mapa"
        >
          {VIEW_DAY_OPTIONS.map((days) => {
            const active = viewDays === days;
            return (
              <button
                key={days}
                type="button"
                onClick={() => onViewDaysChange(days)}
                className={cn(
                  "h-8 rounded-lg px-3 text-xs font-semibold transition-all",
                  active
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900",
                )}
              >
                {days} dias
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}