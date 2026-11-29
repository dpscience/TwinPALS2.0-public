# SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
# SPDX-License-Identifier: MIT
# Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

"""Bi-207 parent feeding and Pb-207 transition identities used by transport and analysis."""

from collections import Counter
import math


ROLES = ("bi207_gamma", "bi207_associated")
PARTICLES = {1: "gamma", 2: "conversion electron", 3: "X-ray", 4: "Auger electron",
             5: "positron", 6: "pair electron", 7: "pair positron"}
ENSDF = "https://www.nndc.bnl.gov/ensnds/207/Pb/ec_decay.pdf"


DECAY_TRANSITIONS = [(2339.935, 569.6988, 1770.228, "M1 + E2"),
                   (2339.935, 897.79, 1442.2, "E2"), (1633.358, 569.6988, 1063.656, "M4 + E5"),
                   (897.79, 569.6988, 328.10, "M1"), (897.79, 0, 897.77, "M1 + E2"),
                   (569.6988, 0, 569.698, "E2")]
LINE_ENERGIES = {round(energy): energy for _, _, energy, _ in DECAY_TRANSITIONS}
REACHABLE = {570: (0, 570), 1633: (0, 570, 1064), 2340: (0, 328, 570, 898, 1442, 1770)}


def source_profile():
    levels = [(2339.935, "7/2−"), (1633.358, "13/2+"), (897.79, "3/2−"),
              (569.6988, "5/2−"), (0, "1/2−")]
    return dict(id="bi207", name="Bismuth-207", label="²⁰⁷Bi · electron capture / β⁺",
                model="parent_decay", half_life_years=31.55, level_half_life_ps=130.5,
                gamma_lines_keV=sorted(t[2] for t in DECAY_TRANSITIONS),
                decay=dict(parent="²⁰⁷Bi", daughter="²⁰⁷Pb", mode="Electron capture / β⁺",
                           levels=[dict(energy_keV=e, spin=j, label="²⁰⁷Pb" if not e else "²⁰⁷Pb*") for e,j in levels],
                           transitions=[dict(from_keV=a, to_keV=b, energy_keV=e, label=l) for a,b,e,l in DECAY_TRANSITIONS]),
                limitations=["Activity counts parent decays. Nuclear and atomic emissions share the parent ID.",
                             "Zero lifetime applies only to the 569.7 keV level. The isomer retains its 0.806 s half-life."],
                references=[dict(title="NNDC ENSDF · Bi-207 decay to Pb-207", url=ENSDF),
                            dict(title="Geant4 · atomic relaxation", url="https://geant4.web.cern.ch/documentation/dev/prm_html/PhysicsReferenceManual/electromagnetic/atomic_relaxation/relaxation.html")])

PARTICLE_TOKENS = {
    "gamma": "g", "conversion electron": "ce", "X-ray": "x", "Auger electron": "au",
    "positron": "beta", "pair electron": "pe", "pair positron": "pp",
}
CONTRIBUTION_GROUPS = {
    "correlated": "coinc", "same_primary": "shared", "accidental": "random",
    "pileup_same_decay": "pile", "pileup_multiple_decays": "multi",
}


def valid_transition(particle, line, energy, level):
    if type(energy) not in (float, int) or not math.isfinite(energy) or energy <= 0:
        return False
    if type(level) not in (float, int) or line not in REACHABLE.get(level, ()):
        return False
    if particle == "gamma":
        return line in LINE_ENERGIES and abs(energy - LINE_ENERGIES[line]) < 1e-6
    if particle == "conversion electron":
        return line in LINE_ENERGIES and energy <= LINE_ENERGIES[line]
    if particle in ("pair electron", "pair positron"):
        return line == 1770
    if particle == "positron":
        return line == 0 and level == 570
    return particle in ("X-ray", "Auger electron")


def valid_emission(prefix, header):
    parent, kind, line, energy, level, ordinal = prefix[8:14]
    return (header.get("source_layout") == "bi207-parent-emission-v1"
            and 0 <= parent < header["parent_decays_requested"] and parent.is_integer()
            and (kind == 1) == (header["role"] == ROLES[0])
            and valid_transition(PARTICLES.get(kind), line, energy, level)
            and ordinal >= 0 and ordinal.is_integer()
            and prefix[15:17] == (0., 0.))


def valid_pulse(pulse, inputs):
    role = pulse["role"]
    particle = pulse.get("particle_kind")
    transition = pulse.get("transition_keV")
    energy = pulse.get("primary_energy_keV")
    delay = pulse.get("emission_offset_ns")
    parent = pulse.get("transport_parent")
    ordinal = pulse.get("emission_index")
    return ((role == 0) == (particle == "gamma")
            and type(transition) is int and valid_transition(particle, transition, energy, pulse.get("initial_level_keV"))
            and type(delay) in (float, int) and delay == pulse["lifetime_ns"]
            and type(parent) is int and 0 <= parent < inputs[role]["header"]["parent_decays_requested"]
            and type(ordinal) is int and ordinal >= 0
            and pulse["record"] < inputs[role]["completion"]["events"])


def energies_for_role(role):
    if role == ROLES[0]:
        return source_profile()["gamma_lines_keV"]
    return {"na22_prompt": [1274.537], "na22_annihilation": [511.0], "co60_1173": [1173.228],
            "co60_1332": [1332.492], ROLES[1]: []}[role]


def annotate_sweep(meta, libraries):
    for pulse in (*meta["pulses"], *meta["timeline"]["pulses"]):
        row = libraries[pulse["role"]].emissions[pulse["record"]]
        pulse.update(particle_kind=PARTICLES[int(row["kind"])], transition_keV=int(row["line"]),
                     primary_energy_keV=float(row["energy"]), initial_level_keV=int(row["level"]),
                     transport_parent=int(row["parent"]), emission_index=int(row["ordinal"]),
                     emission_offset_ns=float(row["offset"]))
    a, b = ([p for p in meta["pulses"] if p["channel"] == ch] for ch in (0, 1))
    if len(a) == len(b) == 1 and a[0]["decay"] == b[0]["decay"]:
        if a[0]["emission_index"] == b[0]["emission_index"]:
            meta["class"] = "same_primary_" + str(a[0]["role"] + 1)
        else:
            meta["class"] = "true_A_start" if a[0]["emission_index"] < b[0]["emission_index"] else "true_B_start"
    meta["flags"]["mixed_primaries"] = len({(p["decay"], p["emission_index"]) for p in meta["pulses"]}) > 1


def contribution_key(category, selected):
    """Preserve particle multiplicity and physical A/B order across all spectrum directions."""
    group = CONTRIBUTION_GROUPS.get(category)
    if group is None:
        return None
    sides = []
    for channel in selected:
        tokens = Counter()
        for pulse in channel:
            kind = pulse["particle_kind"]
            token = PARTICLE_TOKENS[kind]
            if kind in ("gamma", "conversion electron"):
                token += str(pulse["transition_keV"])
            tokens[token] += 1
        sides.append(".".join(k + (f"x{n}" if n > 1 else "") for k, n in sorted(tokens.items())))
    return "_".join(("bi207", group, *sides))
