//! Times: the short labels the app shows ("08:30", "Wed") and the schedule labels it sends
//! ("Tonight 21:00", "Tomorrow 09:00", "Monday 09:00", or an RFC 3339 time).

use chrono::{DateTime, Datelike, Duration, Local, NaiveTime, TimeZone, Weekday};

pub fn now_ms() -> i64 { Local::now().timestamp_millis() }

fn local(ms: i64) -> DateTime<Local> {
    Local.timestamp_millis_opt(ms).single().unwrap_or_else(Local::now)
}

/// The label under a message or in the chat list.
pub fn label(ms: i64, now: DateTime<Local>) -> String {
    let t = local(ms);
    let days = (now.date_naive() - t.date_naive()).num_days();
    match days {
        0 => t.format("%H:%M").to_string(),
        1 => "Yesterday".into(),
        2..=6 => t.format("%a").to_string(),
        _ => t.format("%-d %b").to_string(),
    }
}

/// The label for a message still waiting to be sent.
pub fn due_label(ms: i64, now: DateTime<Local>) -> String {
    let t = local(ms);
    let day = match (t.date_naive() - now.date_naive()).num_days() {
        0 => "Today".to_string(),
        1 => "Tomorrow".to_string(),
        2..=6 => t.format("%a").to_string(),
        _ => return t.format("%a %-d %b, %H:%M").to_string(), // a week or more away: the weekday alone is ambiguous
    };
    format!("{day} {}", t.format("%H:%M"))
}

fn weekday(word: &str) -> Option<Weekday> {
    let w = word.to_ascii_lowercase();
    [Weekday::Mon, Weekday::Tue, Weekday::Wed, Weekday::Thu, Weekday::Fri, Weekday::Sat, Weekday::Sun]
        .into_iter()
        .find(|d| w.len() >= 3 && format!("{d:?}").to_ascii_lowercase().starts_with(&w[..3]))
}

fn at_time(now: DateTime<Local>, days_ahead: i64, time: NaiveTime) -> Option<DateTime<Local>> {
    let date = now.date_naive() + Duration::days(days_ahead);
    Local.from_local_datetime(&date.and_time(time)).earliest()
}

/// When a schedule label means, in the future. `None` when it cannot be read or is in the past.
pub fn parse_due(input: &str, now: DateTime<Local>) -> Option<DateTime<Local>> {
    if let Ok(t) = DateTime::parse_from_rfc3339(input.trim()) {
        let t = t.with_timezone(&Local);
        return (t > now).then_some(t);
    }
    let mut words: Vec<&str> = input.split_whitespace().collect();
    let time = NaiveTime::parse_from_str(words.pop()?, "%H:%M").ok()?;
    let due = match words.as_slice() {
        [] => {
            let today = at_time(now, 0, time)?;
            if today > now { today } else { at_time(now, 1, time)? }
        }
        [w] if w.eq_ignore_ascii_case("today") || w.eq_ignore_ascii_case("tonight") => at_time(now, 0, time)?,
        [w] if w.eq_ignore_ascii_case("tomorrow") => at_time(now, 1, time)?,
        [w] => {
            let target = weekday(w)?;
            let mut ahead = (7 + target.num_days_from_monday() as i64 - now.weekday().num_days_from_monday() as i64) % 7;
            if ahead == 0 && at_time(now, 0, time)? <= now { ahead = 7 }
            at_time(now, ahead, time)?
        }
        _ => return None,
    };
    (due > now).then_some(due)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn wed_noon() -> DateTime<Local> { Local.with_ymd_and_hms(2026, 11, 25, 12, 0, 0).unwrap() } // a Wednesday

    #[test]
    fn reads_schedule_labels() {
        let now = wed_noon();
        assert_eq!(parse_due("Tonight 21:00", now).unwrap().format("%d %H:%M").to_string(), "25 21:00");
        assert_eq!(parse_due("Tomorrow 09:00", now).unwrap().format("%d %H:%M").to_string(), "26 09:00");
        assert_eq!(parse_due("Monday 09:00", now).unwrap().format("%d %a").to_string(), "30 Mon");
        assert_eq!(parse_due("Wednesday 09:00", now).unwrap().format("%d").to_string(), "02"); // next week
        assert_eq!(parse_due("08:00", now).unwrap().format("%d").to_string(), "26"); // passed today
        assert!(parse_due("Today 08:00", now).is_none()); // in the past
        assert!(parse_due("soon", now).is_none());
        assert!(parse_due("2020-01-01T00:00:00Z", now).is_none());
    }

    #[test]
    fn labels_times() {
        let now = wed_noon();
        let ms = |d, h| Local.with_ymd_and_hms(2026, 11, d, h, 30, 0).unwrap().timestamp_millis();
        assert_eq!(label(ms(25, 8), now), "08:30");
        assert_eq!(label(ms(24, 8), now), "Yesterday");
        assert_eq!(label(ms(21, 8), now), "Sat");
        assert_eq!(label(ms(1, 8), now), "1 Nov");
        assert_eq!(due_label(ms(26, 9), now), "Tomorrow 09:30");
        assert_eq!(due_label(ms(28, 9), now), "Sat 09:30");
        assert_eq!(due_label(Local.with_ymd_and_hms(2026, 12, 9, 9, 30, 0).unwrap().timestamp_millis(), now), "Wed 9 Dec, 09:30");
    }
}
