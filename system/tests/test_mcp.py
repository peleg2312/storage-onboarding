"""The MCP server at /mcp, the draft it writes, and the manager's approval."""
import json
import unittest

import helpers

DATA = helpers.fresh_data_dir()

from onboarding import course_files, db, drafts, mcp  # noqa: E402

S = None
CHAPTER = "performance"
TASK, NO_NOTES = "performance-1", "capacity-1"
META = "io.modelcontextprotocol/"


def setUpModule():
    global S
    S = helpers.Server(DATA, keep_exams=True)


def tearDownModule():
    S.stop()


class Mcp(unittest.TestCase):
    n = 0

    def setUp(self):
        self.admin = helpers.admin_client(S.base)
        self.admin.raw("DELETE", "/api/admin/draft")
        self.key = self.admin.post("/api/admin/mcp", {})[1]["key"]
        self.anon = helpers.Client(S.base)

    def send(self, body, key=None, method="POST", **headers):
        h = {"Authorization": "Bearer " + (key or self.key)}
        h.update({k.replace("_", "-"): v for k, v in headers.items()})
        r = self.anon.raw(method, "/mcp", body, csrf=False, headers=h)
        return r[0], (json.loads(r[-1]) if r[-1] else None)

    def rpc(self, method, params=None, **headers):
        return self.send({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, **headers)

    def modern(self, method, params=None, version=mcp.MODERN, **headers):
        p = dict(params or {}, _meta={META + "protocolVersion": version, META + "clientCapabilities": {}})
        h = {"MCP_Protocol_Version": version, "Mcp_Method": method}
        if method == "tools/call":
            h["Mcp_Name"] = p["name"]
        h.update(headers)
        return self.rpc(method, p, **h)

    def tool(self, tool, ok=True, **args):
        st, b = self.rpc("tools/call", {"name": tool, "arguments": args})
        self.assertEqual(st, 200, b)
        self.assertEqual(b["result"]["isError"], not ok, b)
        return b["result"]["content"][0]["text"]

    def draft(self):
        return self.admin.get("/api/admin/draft")[1]

    def approve(self, digest=None):
        return self.admin.post("/api/admin/draft", {"digest": digest or self.draft()["digest"]})[0]

    def edit(self, item=CHAPTER, extra="המשפט החדש"):
        line = next(x for x in self.tool("read_item", id=item).split("\n") if x.startswith("title: "))
        return self.tool("edit_item", id=item, old_text=line, new_text=line + " " + extra)

    def trainee(self):
        Mcp.n += 1
        name = "mcp.t%d" % Mcp.n
        _, pw = helpers.create_user(self.admin, name)
        return helpers.activate(S.base, name, pw)

    # ---------- the door ----------
    def test_only_the_current_key_opens_it(self):
        self.assertEqual(self.rpc("ping")[0], 200)
        self.assertEqual(self.send({"jsonrpc": "2.0", "id": 1, "method": "ping"}, key="onb_wrong")[0], 401)
        new = self.admin.post("/api/admin/mcp", {})[1]["key"]
        self.assertEqual(self.rpc("ping")[0], 401)
        self.key = new
        self.assertNotIn(new, json.dumps(db.get_setting("mcp_key")))
        self.admin.raw("DELETE", "/api/admin/mcp")
        self.assertEqual(self.rpc("ping")[0], 401)

    def test_other_methods_and_other_sites_are_refused(self):
        self.assertEqual(self.send(None, method="GET")[0], 405)
        self.assertEqual(self.rpc("ping", Origin="https://evil.example")[0], 403)
        self.assertEqual(self.rpc("ping", Origin=S.base)[0], 200)

    def test_a_trainee_can_not_make_a_key_or_approve(self):
        t = self.trainee()
        for m, p in (("GET", "mcp"), ("POST", "mcp"), ("DELETE", "mcp"), ("GET", "draft"), ("POST", "draft"), ("DELETE", "draft")):
            self.assertEqual(t.raw(m, "/api/admin/" + p, {} if m == "POST" else None)[0], 403)

    # ---------- the protocol ----------
    def test_the_earlier_protocol(self):
        st, b = self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {}})
        self.assertEqual((st, b["result"]["protocolVersion"]), (200, "2025-06-18"))
        self.assertEqual(self.rpc("initialize", {"protocolVersion": "1999"})[1]["result"]["protocolVersion"], mcp.LEGACY[0])
        self.assertEqual(self.send({"jsonrpc": "2.0", "method": "notifications/initialized"}), (202, None))
        self.assertEqual(len(self.rpc("tools/list", MCP_Protocol_Version="2025-06-18")[1]["result"]["tools"]), len(mcp.TOOLS))
        self.assertEqual(self.rpc("nope")[1]["error"]["code"], -32601)

    def test_the_2026_protocol(self):
        st, b = self.modern("server/discover")
        self.assertEqual(st, 200, b)
        self.assertEqual((b["result"]["supportedVersions"], b["result"]["resultType"]), ([mcp.MODERN], "complete"))
        self.assertIn("ttlMs", self.modern("tools/list")[1]["result"])
        self.assertFalse(self.modern("tools/call", {"name": "draft_status"})[1]["result"]["isError"])
        self.assertFalse(self.modern("tools/call", {"name": "draft_status"}, Mcp_Name="=?base64?ZHJhZnRfc3RhdHVz?=")[1]["result"]["isError"])

        def code(r):
            return r[0], r[1]["error"]["code"]
        self.assertEqual(code(self.modern("tools/list", version="2099-01-01")), (400, -32022))
        self.assertEqual(code(self.modern("tools/list", Mcp_Method="other")), (400, -32020))
        self.assertEqual(code(self.modern("tools/list", MCP_Protocol_Version="2025-06-18")), (400, -32020))
        self.assertEqual(code(self.modern("tools/call", {"name": "draft_status"}, Mcp_Name="other")), (400, -32020))
        self.assertEqual(code(self.modern("nope")), (404, -32601))

    def test_bad_bodies(self):
        self.assertEqual(self.send([1])[0], 400)
        self.assertEqual(self.send({"id": 1, "method": "ping"})[1]["error"]["code"], -32600)
        self.assertEqual(self.rpc("tools/call", {"name": ["x"]})[1]["error"]["code"], -32602)
        self.tool("read_item", ok=False)
        self.tool("read_item", ok=False, id=5)
        self.tool("read_item", ok=False, id=CHAPTER, more="x")

    def test_texts_fit_what_claude_code_keeps(self):
        for text in [mcp.INSTRUCTIONS] + [t["description"] for t in mcp.TOOLS]:
            self.assertLessEqual(len(text), 2048)

    # ---------- reading ----------
    def test_reading_the_course(self):
        guide = self.tool("read_guide")
        self.assertIn("### HTML you can use", guide)
        outline = self.tool("course_outline")
        self.assertIn("\n%s: " % CHAPTER, outline)
        self.assertIn("\n  %s: " % TASK, outline)
        self.assertEqual(len([x for x in outline.split("\n") if x.startswith("  ")]), len(drafts.live_content()["tasks"]))
        self.assertIn("title: ", self.tool("read_item", id=TASK))
        self.assertIn("mds", self.tool("search_course", query="zoning MDS"))
        self.assertEqual(self.tool("search_course", query="qqqzzz"), "nothing found")
        self.tool("read_item", ok=False, id="../../etc/passwd")

    # ---------- the draft ----------
    def test_an_edit_waits_for_approval(self):
        t = self.trainee()
        self.assertIn("no problems", self.edit())
        self.assertNotIn("המשפט החדש", json.dumps(t.get("/api/chapter/" + CHAPTER)[1], ensure_ascii=False))
        self.assertEqual([x for x in self.admin.get("/api/me")[1].get("notifications", []) if x.get("kind") == "nothing"], [])
        self.assertEqual(db.q1("SELECT COUNT(*) n FROM notifications WHERE kind='draft' AND read_at IS NULL")["n"], 1)
        self.assertIn(CHAPTER, self.tool("draft_status"))
        d = self.draft()
        self.assertEqual((d["count"], d["problems"], len(d["diff"]["changed"])), (1, [], 1))
        self.edit(extra="ועוד אחד")
        self.assertEqual(self.approve(d["digest"]), 409)
        self.assertEqual(self.approve(), 200)
        self.assertIn("המשפט החדש", db.q1("SELECT title FROM chapters WHERE id=?", (CHAPTER,))["title"])
        self.assertEqual(self.draft(), {"count": 0})
        self.assertEqual(db.q1("SELECT COUNT(*) n FROM notifications WHERE kind='draft' AND read_at IS NULL")["n"], 0)

    def test_edit_needs_one_exact_match(self):
        self.assertIn("0 times", self.tool("edit_item", ok=False, id=CHAPTER, old_text="אין כזה טקסט", new_text="x"))
        self.tool("edit_item", ok=False, id=CHAPTER, old_text="", new_text="x")
        self.assertEqual(self.draft(), {"count": 0})

    def test_undoing_an_edit_empties_the_draft(self):
        before = self.tool("read_item", id=TASK)
        self.edit(TASK)
        self.tool("write_task", id=TASK, chapter=CHAPTER, text=before)
        self.assertEqual(self.draft(), {"count": 0})

    def test_a_new_task_gets_its_place(self):
        text = self.tool("read_item", id=TASK).replace("title: ", "title: חדש ", 1)
        self.assertIn("no problems", self.tool("write_task", id=CHAPTER + "-90", chapter=CHAPTER, text=text))
        self.assertEqual(self.draft()["diff"]["tasks_added"], [CHAPTER + "-90"])
        self.assertEqual(self.approve(), 200)
        tasks = [t["id"] for t in drafts.live_content()["tasks"] if t["chapter_id"] == CHAPTER]
        self.assertEqual(tasks[-1], CHAPTER + "-90")
        self.tool("write_task", ok=False, id=CHAPTER + "-90", chapter="mds", text=text)
        self.tool("write_task", ok=False, id="../x", chapter=CHAPTER, text=text)
        self.tool("write_task", ok=False, id="ok-1", chapter="nope", text=text)

    def test_a_new_chapter(self):
        text = "\n".join(x for x in self.tool("read_item", id=CHAPTER).split("\n") if "data-task=" not in x)
        self.tool("write_chapter", ok=False, id="extra", text=text)
        self.assertIn("no problems", self.tool("write_chapter", id="extra", text=text, after=CHAPTER))
        self.assertEqual(self.draft()["diff"]["chapters_added"], ["extra"])
        self.assertEqual(self.approve(), 200)
        ids = [c["id"] for c in drafts.live_content()["chapters"]]
        self.assertEqual(ids.index("extra"), ids.index(CHAPTER) + 1)

    def test_a_broken_draft_can_not_be_approved(self):
        self.assertIn("Problems", self.tool("write_task", id=TASK, chapter=CHAPTER, text="no header"))
        self.assertTrue(self.draft()["problems"])
        self.assertEqual(self.admin.post("/api/admin/draft", {"digest": "x"})[0], 400)
        self.tool("discard_draft")
        self.assertEqual(self.draft(), {"count": 0})

    def test_a_live_change_is_not_overwritten(self):
        self.edit(TASK, "טיוטה")
        with db.tx() as c:
            c.execute("UPDATE tasks SET title='שונה בינתיים' WHERE id=?", (TASK,))
        self.assertIn("live course changed", self.draft()["problems"][0])
        self.assertIn("LIVE VERSION", self.tool("read_item", id=TASK))
        self.tool("edit_item", ok=False, id=TASK, old_text="a", new_text="b")
        live = course_text(TASK).replace("שונה בינתיים", "שונה פעמיים")
        self.assertIn("no problems", self.tool("write_task", id=TASK, chapter=CHAPTER, text=live))

    # ---------- answers ----------
    def test_checking_answers(self):
        t = self.trainee()
        with db.tx() as c:
            c.execute("UPDATE tasks SET mentor_html='' WHERE id=?", (NO_NOTES,))

        def submit(task, body):
            st, b = t.post("/api/submissions", {"task_id": task, "body": body})
            self.assertEqual(st, 200, b)
            return str(b["id"])
        sid, other = submit(TASK, "התשובה הראשונה"), submit(NO_NOTES, "בלי הערות")
        text = self.tool("answers_to_check")
        self.assertIn("answer_id %s " % sid, text)
        self.assertIn("התשובה הראשונה", text)
        self.assertNotIn("answer_id %s " % other, text)
        self.assertNotIn("mcp.t", text)
        self.tool("return_answer", ok=False, answer_id=other, decision="approve", comment="טוב")
        self.tool("return_answer", ok=False, answer_id=sid, decision="great", comment="טוב")
        self.tool("return_answer", ok=False, answer_id=sid, decision="fix", comment=" ")
        self.assertIn("trainee", self.tool("return_answer", answer_id=sid, decision="fix", comment="חסר ההסבר על IOPS"))
        got = t.get("/api/submissions/" + sid)[1]
        self.assertIn("חסר ההסבר על IOPS", json.dumps(got, ensure_ascii=False))
        self.tool("return_answer", ok=False, answer_id=sid, decision="approve", comment="טוב")
        again = submit(TASK, "גרסה שנייה")
        self.assertIn("חסר ההסבר על IOPS", self.tool("answers_to_check"))
        self.assertIn("mentor", self.tool("return_answer", answer_id=again, decision="mentor", comment="לא ברור"))
        self.assertNotIn("לא ברור", json.dumps(t.get("/api/submissions/" + again)[1], ensure_ascii=False))
        self.assertIn("No answers", self.tool("answers_to_check"))


def course_text(item):
    """The live text of an item, without the draft."""
    with drafts.course() as co:
        return co.live[drafts.item_path(co, item)]


if __name__ == "__main__":
    unittest.main()
