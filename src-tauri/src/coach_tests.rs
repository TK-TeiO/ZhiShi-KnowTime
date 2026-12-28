use super::*;
use std::io::Cursor;

fn fixture(db: &mut Connection, a: Access) -> i64 {
    let start: i64 = db
        .query_row("SELECT unixepoch('2026-01-05','utc')*1000", [], |r| {
            r.get(0)
        })
        .unwrap();
    let stamp = |m: i64| start + m * 60000;
    let body = json!({
        "provider":"neverShare","endpoint":"neverShare","study":{"minutes":60},
        "items":[{"id":"a","name":"自习","parent":""},{"id":"b","name":"例题","parent":"a","done":true,"target":30}],
        "logs":[{"start":stamp(-10),"end":stamp(15),"task":"b","title":"neverShare"},
                {"start":stamp(10),"end":stamp(20),"task":"a"}],
        "active":{"task":"b","parts":[[stamp(40),stamp(45)]],"limit":600000,"since":stamp(60)},
        "schedule":[{"day":"2026-01-04","start":1420,"end":1470,"task":"a"}],
        "notes":[{"day":"2026-01-05","kind":"知识笔记","text":"neverShare"},
                 {"day":"2026-01-05","kind":"每日总结","text":"今天已理解","question":"neverShare"},
                 {"day":"2026-01-04","kind":"每日总结","text":"neverShare"}],
        "chat":{"threads":[{"messages":[{"text":"neverShare"}]}]}
    });
    crate::save_to(db, 0, body).unwrap();
    a.save(db).unwrap();
    stamp(120)
}
fn access() -> Access {
    Access {
        enabled: true,
        details: true,
        reviews: true,
    }
}
#[test]
fn read_only_queries_do_not_grant_access_and_respect_revocation() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("sample.db");
    assert!(open_read_only(&path).is_err());
    assert!(!path.exists());
    let mut db = crate::open(&path).unwrap();
    let mut reader = open_read_only(&path).unwrap();
    assert!(reader.execute("DELETE FROM journal", []).is_err());
    assert_eq!(
        snapshot(&mut reader, "zhishi_overview", &json!({}), 1),
        Err(DENIED)
    );
    let now = fixture(
        &mut db,
        Access {
            enabled: true,
            ..Default::default()
        },
    );
    let basic = snapshot(&mut reader, "zhishi_overview", &json!({}), now).unwrap();
    assert_eq!(basic["focusMs"], 35 * 60000);
    for hidden in ["neverShare", "例题", "今天已理解", "自习"] {
        assert!(!basic.to_string().contains(hidden))
    }
    for key in ["zhishi_review", "zhishi_tasks", "zhishi_day"] {
        assert!(snapshot(&mut reader, key, &json!({}), now).is_err())
    }
    access().save(&mut db).unwrap();
    let report = snapshot(&mut reader, "zhishi_review", &json!({}), now).unwrap();
    assert_eq!(report["reviews"], json!(["今天已理解"]));
    assert!(!report.to_string().contains("neverShare"));
    Access::default().save(&mut db).unwrap();
    assert_eq!(
        snapshot(&mut reader, "zhishi_review", &json!({}), now),
        Err(DENIED)
    );
    assert_eq!(
        db.query_row("SELECT revision FROM journal", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}
#[test]
fn weekly_plan_has_its_own_dates_exceptions_and_no_copied_focus() {
    let mut db = crate::open(Path::new(":memory:")).unwrap();
    let now = fixture(&mut db, access());
    db.execute("UPDATE journal SET body=json_set(body,'$.schedule',json(?1))",
        [json!([{"day":"2026-01-04","start":1420,"end":1470,"task":"a","weekly":true,
           "skips":["2026-01-18"],"until":"2026-01-25"}]).to_string()]).unwrap();
    for (weeks,minutes) in [(1,30),(2,0),(3,30),(4,0)] {
        let result = snapshot(&mut db,"zhishi_day",&json!({}),now+weeks*7*86400000).unwrap();
        assert_eq!(result["days"][0]["scheduledMs"],minutes*60000);
        assert_eq!(result["days"][0]["matchedMs"],0);
    }
}

#[test]
fn calendar_splits_midnight_and_counts_matching_children_once() {
    let mut db = crate::open(Path::new(":memory:")).unwrap();
    let now = fixture(&mut db, access());
    let week = snapshot(&mut db, "zhishi_overview", &json!({"period":"last7"}), now).unwrap();
    assert_eq!(week["days"].as_array().unwrap().len(), 7);
    assert_eq!(week["daysWithFocus"], 2);
    assert_eq!(week["focusMs"], 45 * 60000);
    assert_eq!(week["scheduledMs"], 50 * 60000);
    assert_eq!(week["matchedMs"], 30 * 60000);
    assert_eq!(week["reviewCount"], 2);
    assert_eq!(week["currentGoalMinutes"], 60);
    assert_eq!(week["todayRemainingMs"], 25 * 60000);
    assert_eq!(week["timerState"], "finished");
    let detail = snapshot(&mut db, "zhishi_day", &json!({}), now).unwrap();
    assert_eq!(detail["days"][0]["schedule"][0]["start"], "00:00");
    assert_eq!(detail["days"][0]["focus"][0]["task"], "自习 / 例题");
    assert_eq!(detail["days"][0]["focus"][3]["focusMs"], 5 * 60000);
    let tasks = snapshot(&mut db, "zhishi_tasks", &json!({}), now).unwrap();
    assert_eq!(tasks["doneCount"], 1);
    assert_eq!(tasks["tasks"][0]["totalFocusMs"], 35 * 60000);
    assert!(!detail.to_string().contains("neverShare"));
}
#[test]
fn requests_reject_unknown_fields_bad_dates_and_write_tools() {
    let mut db = crate::open(Path::new(":memory:")).unwrap();
    let now = fixture(&mut db, access());
    for args in [
        json!({"from":"2026-02-29","to":"2026-03-01"}),
        json!({"from":"2026-01-01","to":"2026-02-01"}),
        json!({"period":"last30","path":"x"}),
        json!({"from":"2026-01-01"}),
        json!({"period":"year"}),
        json!({"sql":"SELECT 1"}),
    ] {
        assert!(snapshot(&mut db, "zhishi_overview", &args, now).is_err());
    }
    assert!(snapshot(&mut db, "zhishi_update", &json!({}), now).is_err());
    assert!(snapshot(&mut db, "zhishi_tasks", &json!({"offset":-1}), now).is_err());
    let chosen = snapshot(
        &mut db,
        "zhishi_overview",
        &json!({"from":"2026-01-01","to":"2026-01-05"}),
        now,
    )
    .unwrap();
    assert_eq!(chosen["days"].as_array().unwrap().len(), 5);
}
#[test]
fn protocol_has_no_output_for_notifications_and_no_write_api() {
    let messages = [
        json!({"jsonrpc":"2.0","id":0,"method":"tools/list"}),
        json!({"jsonrpc":"2.0","id":"init","method":"initialize","params":{"protocolVersion":"2025-06-18"}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"zhishi_overview"}}),
        json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"zhishi_write"}}),
        json!({"jsonrpc":"2.0","id":5,"method":"ping"}),
    ];
    let input = messages.map(|v| v.to_string()).join("\n");
    let mut output = Vec::new();
    mcp::serve(Cursor::new(input), &mut output, |_, _| Err(DENIED)).unwrap();
    let lines: Vec<Value> = std::str::from_utf8(&output)
        .unwrap()
        .lines()
        .map(|s| serde_json::from_str(s).unwrap())
        .collect();
    assert_eq!(lines.len(), 6);
    assert_eq!(lines[0]["error"]["code"], -32002);
    assert_eq!(lines[1]["result"]["protocolVersion"], "2025-06-18");
    let tools = lines[2]["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 4);
    assert!(tools
        .iter()
        .all(|t| t["annotations"]["readOnlyHint"] == true));
    assert_eq!(lines[3]["result"]["isError"], true);
    assert_eq!(lines[4]["error"]["code"], -32602);
    assert_eq!(lines[5]["result"], json!({}));
}

#[test]
fn paused_and_rest_time_do_not_inflate_focus() {
    let mut db = crate::open(Path::new(":memory:")).unwrap();
    let now = fixture(&mut db, access());
    for (rev, active, expected, state) in [
        (
            1,
            json!({"since":0,"parts":[[now-60000,now-30000]]}),
            30000,
            "paused",
        ),
        (2, json!({"phase":"rest","since":now-120000}), 0, "rest"),
        (3, Value::Null, 0, "idle"),
        (4, json!({"since":now-12000}), 12000, "running"),
    ] {
        crate::save_to(&db, rev, json!({"active":active})).unwrap();
        let report = snapshot(&mut db, "zhishi_overview", &json!({}), now).unwrap();
        assert_eq!(report["focusMs"], expected);
        assert_eq!(report["timerState"], state);
        assert!(report["todayRemainingMs"].is_null());
    }
}
