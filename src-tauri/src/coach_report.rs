//! 监督数据投影。外部参数只能选择预设的时间范围，不接受路径、SQL 或字段名。
use super::{Result, INVALID, UNAVAILABLE};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn number(v: &Value) -> i64 {
    v.as_i64().unwrap_or(0)
}
fn clip(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

fn shift(db: &Connection, date: &str, n: i64) -> Result<String> {
    db.query_row("SELECT date(?1, ?2 || ' days')", (date, n), |r| r.get(0))
        .map_err(|_| INVALID)
}
fn valid(db: &Connection, v: &Value) -> Result<String> {
    let date = text(v);
    if date.len() != 10
        || !date.is_ascii()
        || !("1970-01-01"..="9998-12-31").contains(&date)
        || shift(db, date, 0)? != date
    {
        return Err(INVALID);
    }
    Ok(date.to_owned())
}
fn bounds(db: &Connection, args: &Value, name: &str, today: &str) -> Result<(String, String)> {
    let keys = args.as_object().ok_or(INVALID)?;
    if name != "zhishi_overview" {
        if keys.keys().any(|k| k != "date") {
            return Err(INVALID);
        }
        let date = match keys.get("date") {
            Some(d) => valid(db, d)?,
            None => today.to_string(),
        };
        return Ok((date.clone(), date));
    }
    if keys.len() == 2 && keys.contains_key("from") && keys.contains_key("to") {
        let first = valid(db, &args["from"])?;
        let last = valid(db, &args["to"])?;
        if last < first || last > shift(db, &first, 30)? {
            return Err("日期范围应为连续的 1 至 31 天。");
        }
        return Ok((first, last));
    }
    if keys.keys().any(|k| k != "period") {
        return Err(INVALID);
    }
    let days = match keys.get("period").map(text) {
        None | Some("today") => 1,
        Some("yesterday") => {
            let date = shift(db, today, -1)?;
            return Ok((date.clone(), date));
        }
        Some("last7") => 7,
        Some("last30") => 30,
        _ => return Err(INVALID),
    };
    Ok((shift(db, today, 1 - days)?, today.into()))
}
// 把每个自然日的本地钟点单独转换为时间戳，跨日、夏令时都不依赖固定 UTC 偏移。
fn instant(db: &Connection, day: &str, minute: i64) -> Result<i64> {
    db.query_row(
        "SELECT unixepoch(?1, ?2 || ' minutes', 'utc') * 1000",
        (day, minute),
        |r| r.get(0),
    )
    .map_err(|_| UNAVAILABLE)
}
fn clock(db: &Connection, ms: i64) -> Result<String> {
    db.query_row(
        "SELECT strftime('%H:%M:%S',?1/1000,'unixepoch','localtime')",
        [ms],
        |r| r.get(0),
    )
    .map_err(|_| UNAVAILABLE)
}

struct Segment<'a> {
    task: &'a str,
    start: i64,
    end: i64,
}
fn segments(data: &Value, now: i64) -> (Vec<Segment<'_>>, &'static str) {
    let mut result = Vec::new();
    for l in list(&data["logs"]) {
        let (start, end) = (number(&l["start"]), number(&l["end"]));
        if start > 0 && end > start {
            result.push(Segment {
                task: text(&l["task"]),
                start,
                end,
            })
        }
    }
    let a = &data["active"];
    let mut timer = "idle";
    if a["phase"] == "rest" {
        timer = "rest";
    } else if a.is_object() {
        let task = text(&a["task"]);
        let mut elapsed = 0i64;
        for p in list(&a["parts"]) {
            let (start, end) = (number(&p[0]), number(&p[1]));
            if start > 0 && end > start {
                elapsed = elapsed.saturating_add(end - start);
                result.push(Segment { task, start, end });
            }
        }
        let start = number(&a["since"]);
        timer = if start > 0 { "running" } else { "paused" };
        if start > 0 && start <= now {
            let limit = number(&a["limit"]);
            let end = if limit > 0 {
                let deadline = start.saturating_add((limit - elapsed).max(0));
                if now >= deadline {
                    timer = "finished"
                }
                now.min(deadline)
            } else {
                now
            };
            if end > start {
                result.push(Segment { task, start, end })
            }
        }
    }
    result.sort_by_key(|l| l.start);
    (result, timer)
}

type Index<'a> = HashMap<&'a str, &'a Value>;
fn parents<'a>(index: &Index<'a>, task: &'a str) -> Vec<&'a str> {
    let mut ids = Vec::new();
    let mut key = task;
    while !key.is_empty() && !ids.contains(&key) {
        ids.push(key);
        let Some(item) = index.get(key) else { break };
        key = text(&item["parent"]);
    }
    ids
}
fn path(index: &Index, task: &str) -> String {
    let names: Vec<_> = parents(index, task)
        .into_iter()
        .rev()
        .filter_map(|key| index.get(key).map(|v| text(&v["name"])))
        .collect();
    if names.is_empty() {
        "未关联任务".into()
    } else {
        clip(&names.join(" / "), 200)
    }
}

fn tasks(data: &Value, index: &Index, logs: &[Segment], offset: usize) -> Value {
    let mut totals: HashMap<&str, i64> = HashMap::new();
    for l in logs {
        for id in parents(index, l.task) {
            let entry = totals.entry(id).or_default();
            *entry = entry.saturating_add(l.end - l.start);
        }
    }
    let items = list(&data["items"]);
    let parents: HashSet<_> = items.iter().map(|t| text(&t["parent"])).collect();
    let leaves: Vec<_> = items
        .iter()
        .filter(|t| !text(&t["parent"]).is_empty() && !parents.contains(text(&t["id"])))
        .collect();
    let complete = leaves.iter().filter(|t| t["done"] == true).count();
    let page:Vec<_>=leaves.iter().skip(offset).take(50).map(|t|{
        let id=text(&t["id"]);
        json!({"task":path(index,id),"due":clip(text(&t["due"]),10),"done":t["done"]==true,
            "targetMinutes":number(&t["target"]),"totalFocusMs":totals.get(id).copied().unwrap_or(0)})
    }).collect();
    let next = offset.saturating_add(page.len());
    json!({"leafCount":leaves.len(),"doneCount":complete,"tasks":page,"nextOffset":(next<leaves.len()).then_some(next)})
}

fn review(db: &Connection, day: &str) -> Result<Value> {
    // 只读该日的每日总结正文，排除提问、附件、知识笔记和其他笔记字段。
    let mut stmt = db
        .prepare(
            "SELECT substr(n.value->>'$.text',1,4001)
        FROM journal j,json_each(j.body,'$.notes') n WHERE j.id=1 AND n.value->>'$.kind'='每日总结'
        AND n.value->>'$.day'=?1 AND json_type(n.value,'$.text')='text' LIMIT 11",
        )
        .map_err(|_| UNAVAILABLE)?;
    let mut texts = stmt
        .query_map([day], |r| r.get::<_, String>(0))
        .map_err(|_| UNAVAILABLE)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| UNAVAILABLE)?;
    let mut truncated = texts.len() > 10;
    texts.truncate(10);
    for s in &mut texts {
        if s.chars().count() > 4000 {
            truncated = true;
            *s = clip(s, 4000)
        }
    }
    Ok(json!({"date":day,"reviews":texts,"truncated":truncated}))
}

fn day_report(
    db: &Connection,
    day: &str,
    data: &Value,
    index: &Index,
    logs: &[Segment],
    details: bool,
) -> Result<Value> {
    let left = instant(db, day, 0)?;
    let right = instant(db, day, 1440)?;
    let mut focus = 0i64;
    let mut count = 0;
    let mut parts = vec![];
    let mut plan = vec![];
    let mut planned = 0i64;
    let mut matched = 0i64;
    let mut slots = 0;
    let relevant: Vec<_> = logs
        .iter()
        .filter(|l| l.start < right && l.end > left)
        .collect();
    for l in &relevant {
        let start = l.start.max(left);
        let end = l.end.min(right);
        focus = focus.saturating_add(end - start);
        count += 1;
        if details && parts.len() < 100 {
            parts.push(json!({"task":path(index,l.task),"start":clock(db,start)?,
                "end":if end==right{"24:00:00".into()}else{clock(db,end)?},"focusMs":end-start}));
        }
    }
    let yesterday = shift(db, day, -1)?;
    let mut windows = Vec::new();
    for slot in list(&data["schedule"]) {
        let source = text(&slot["day"]);
        let offset = if slot["weekly"].as_bool() == Some(true) {
            let until = text(&slot["until"]);
            let Some(days) = db.query_row(
                "SELECT CAST(julianday(?1) - julianday(?2) AS INTEGER)",
                (day, source), |r| r.get::<_, Option<i64>>(0)
            ).map_err(|_| INVALID)? else { continue };
            if days < 0 || days % 7 > 1 { continue; }
            let actual = if days % 7 == 0 { day } else { yesterday.as_str() };
            if (!until.is_empty() && actual > until)
                || list(&slot["skips"]).iter().any(|v| text(v) == actual) {
                continue;
            }
            if actual == day { 0 } else { 1440 }
        } else if source == day { 0 } else if source == yesterday { 1440 } else { continue };
        let start = number(&slot["start"]).clamp(0, 2880) - offset;
        let end = number(&slot["end"]).clamp(0, 2880) - offset;
        let (start, end) = (start.max(0), end.min(1440));
        if start < end {
            windows.push((start, end, text(&slot["task"])))
        }
    }
    windows.sort_by_key(|w| w.0);
    for (start, end, task) in windows {
        slots += 1;
        planned += (end - start) * 60000;
        let mut cursor = instant(db, day, start)?;
        let until = instant(db, day, end)?;
        let mut covered = 0;
        // 与时间安排页一致，匹配本任务及子任务，重叠部分只计一次。
        for l in &relevant {
            if l.start >= until {
                break;
            }
            if l.end <= cursor || !parents(index, l.task).contains(&task) {
                continue;
            }
            covered += l.end.min(until) - l.start.max(cursor);
            cursor = cursor.max(l.end);
            if cursor >= until {
                break;
            }
        }
        matched += covered;
        if details && plan.len() < 100 {
            let hm = |m: i64| format!("{:02}:{:02}", m / 60, m % 60);
            plan.push(json!({"task":path(index,task),"start":hm(start),"end":hm(end),"matchedMs":covered}));
        }
    }
    let reviews = list(&data["reviewDays"])
        .iter()
        .filter(|d| **d == day)
        .count();
    let mut result = json!({"date":day,"focusMs":focus,"segments":count,"scheduledMs":planned,
        "scheduledSlots":slots,"matchedMs":matched,"reviewCount":reviews});
    if details {
        result["truncated"] = json!(parts.len() != count || plan.len() != slots);
        result["focus"] = json!(parts);
        result["schedule"] = json!(plan);
    }
    Ok(result)
}

pub(super) fn build(db: &Connection, name: &str, args: &Value, now: i64) -> Result<Value> {
    let today: String = db
        .query_row("SELECT date(?1/1000,'unixepoch','localtime')", [now], |r| {
            r.get(0)
        })
        .map_err(|_| UNAVAILABLE)?;
    let mut offset = 0;
    let (mut day, last) = match name {
        "zhishi_tasks" => {
            if args
                .as_object()
                .ok_or(INVALID)?
                .keys()
                .any(|k| k != "offset")
            {
                return Err(INVALID);
            }
            if let Some(n) = args.get("offset") {
                offset = n.as_u64().ok_or(INVALID)? as usize
            }
            (today.clone(), today.clone())
        }
        "zhishi_review" | "zhishi_day" | "zhishi_overview" => bounds(db, args, name, &today)?,
        _ => return Err(INVALID),
    };
    if name == "zhishi_review" {
        return review(db, &day);
    }
    let source: String = db.query_row(
        "SELECT json_object(
        'items',json_extract(body,'$.items'),'logs',json_extract(body,'$.logs'),
        'active',json_extract(body,'$.active'),'schedule',json_extract(body,'$.schedule'),
        'goal',json_extract(body,'$.study.minutes'),
        'reviewDays',json((SELECT json_group_array(n.value->>'$.day') FROM json_each(body,'$.notes') n
         WHERE n.value->>'$.kind'='每日总结'))) FROM journal WHERE id=1",
        [], |r|r.get(0)
    ).map_err(|_|UNAVAILABLE)?;
    let data: Value = serde_json::from_str(&source).map_err(|_| UNAVAILABLE)?;
    let (logs, timer) = segments(&data, now);
    let index: Index = list(&data["items"])
        .iter()
        .map(|v| (text(&v["id"]), v))
        .collect();
    if name == "zhishi_tasks" {
        return Ok(tasks(&data, &index, &logs, offset));
    }
    let mut days = Vec::new();
    loop {
        days.push(day_report(
            db,
            &day,
            &data,
            &index,
            &logs,
            name == "zhishi_day",
        )?);
        if day == last {
            break;
        }
        day = shift(db, &day, 1)?;
    }
    let sum = |k: &str| {
        days.iter()
            .map(|d| number(&d[k]))
            .fold(0i64, i64::saturating_add)
    };
    let total = sum("focusMs");
    let goal = number(&data["goal"]);
    let recorded = days.iter().filter(|d| number(&d["focusMs"]) > 0).count();
    let remaining = days
        .iter()
        .find(|d| d["date"] == today)
        .filter(|_| goal > 0)
        .map(|d| (goal.saturating_mul(60000) - number(&d["focusMs"])).max(0));
    Ok(json!({
      "localToday":today,"currentGoalMinutes":goal,"todayRemainingMs":remaining,"timerState":timer,
      "focusMs":total,"averageMs":total/days.len() as i64,"daysWithFocus":recorded,
      "scheduledMs":sum("scheduledMs"),"matchedMs":sum("matchedMs"),
      "reviewCount":sum("reviewCount"),"days":days
    }))
}
