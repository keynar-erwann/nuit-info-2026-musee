"""Tests du choix des répliques des PNJ (dialogue.py) : `python test_dialogue.py` ou pytest."""

import random
from collections import Counter

import dialogue
import museum


def test_data_is_consistent():
    artwork_ids = {a["id"] for a in museum.load()["artworks"]}
    room_ids = museum.room_ids()
    ids = [l["id"] for l in dialogue.all_lines()]
    assert len(ids) == len(set(ids)), "identifiants de répliques en double"
    for line in dialogue.all_lines():
        assert line.get("kind", "comment") in ("comment", "reply")
        assert line["artwork"] is None or line["artwork"] in artwork_ids, line["id"]
        assert line["room"] is None or line["room"] in room_ids, line["id"]
        assert set(line["traits"]) == set(dialogue.TRAITS), line["id"]
        if line.get("kind") == "reply":
            assert len(line["text"]) <= 110, line["id"]
    covered = Counter(l["artwork"] for l in dialogue.all_lines() if l["artwork"])
    assert all(covered[a] >= 3 for a in artwork_ids), "chaque œuvre doit avoir plusieurs répliques"
    for npc in dialogue.list_npcs():
        assert set(npc["personality"]) == set(dialogue.TRAITS), npc["id"]
        assert set(npc["interests"]) <= room_ids, npc["id"]


def test_personalities_pick_different_lines():
    rng = random.Random(1)
    picks = {}
    for npc in dialogue.list_npcs():
        top = Counter(dialogue.pick_line(npc, "jwst", rng=rng)["id"] for _ in range(50))
        picks[npc["id"]] = top.most_common(1)[0][0]
    # Le sceptique, la poétesse et le blagueur n'ont pas la même réplique favorite.
    assert len({picks["gerard"], picks["ines"], picks["kevin"]}) == 3, picks
    assert picks["gerard"] == "jwst-2" and picks["ines"] == "jwst-5" and picks["kevin"] == "jwst-3", picks


def test_tiers_artwork_then_room_then_global():
    npc = dialogue.get_npc("lea")
    assert dialogue.pick_line(npc, "crispr")["artwork"] == "crispr"
    room_line = dialogue.pick_line(npc, None, room_id="espace")
    assert room_line["room"] == "espace" and room_line["artwork"] is None
    glob = dialogue.pick_line(npc, None)
    assert glob["artwork"] is None and glob["room"] is None and glob.get("kind") == "comment"
    # Plus de répliques sur l'œuvre : on passe à la salle.
    used = {l["id"] for l in dialogue.all_lines() if l["artwork"] == "crispr"}
    assert dialogue.pick_line(npc, "crispr", exclude=used)["room"] == "sante"


def test_chat_alternates_without_repeats():
    a, b = dialogue.get_npc("gerard"), dialogue.get_npc("kevin")
    for turns, expected in ((1, 2), (4, 4), (9, 6)):
        lines = dialogue.chat(a, b, "philae", turns)
        assert len(lines) == expected
        assert [l["npc"] for l in lines] == ["gerard", "kevin"] * (expected // 2)
        assert len({l["id"] for l in lines}) == expected
    lines = dialogue.chat(a, b, "philae", 2)
    assert dialogue.get_line(lines[0]["id"])["kind"] == "comment"
    assert dialogue.get_line(lines[1]["id"])["kind"] == "reply"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("OK", name)
