import { useEffect, useState } from "react";
import { addDays, startOfDay, toDateKey } from "./studyCalendar";

/** 今日の日付（端末の時刻）。開いたまま日付をまたいだときや、画面に戻ったときに更新する。 */
export function useToday() {
  const [today, setToday] = useState(() => toDateKey(new Date()));
  useEffect(() => {
    const update = () => setToday(toDateKey(new Date()));
    update();
    const untilMidnight = addDays(startOfDay(new Date()), 1) - Date.now();
    const timer = window.setTimeout(update, untilMidnight + 500);
    document.addEventListener(`visibilitychange`, update);
    window.addEventListener(`pageshow`, update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener(`visibilitychange`, update);
      window.removeEventListener(`pageshow`, update);
    };
  }, [today]);
  return today;
}
