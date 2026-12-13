"""Builds the unsigned 'Paisa Voice' iPhone Shortcut (docs: AGENTS.md → Voice entry).
Sign on a Mac:  shortcuts sign --mode anyone --input paisa-voice-unsigned.shortcut --output "Paisa Voice.shortcut"
The token is asked on import (never stored in this file)."""
import plistlib, sys, uuid

URL = "https://paisa-tracker-app.vercel.app/api/voice"
U = lambda: str(uuid.uuid4()).upper()
att = lambda u, name: {"OutputUUID": u, "Type": "ActionOutput", "OutputName": name}
var = lambda u, name: {"Value": att(u, name), "WFSerializationType": "WFTextTokenAttachment"}
tok = lambda u, name: {"Value": {"string": "￼", "attachmentsByRange": {"{0, 1}": att(u, name)}}, "WFSerializationType": "WFTextTokenString"}
txt = lambda s: {"Value": {"string": s, "attachmentsByRange": {}}, "WFSerializationType": "WFTextTokenString"}
def body(*items):  # JSON request body: (key, value-token) pairs, all text items
    return {"Value": {"WFDictionaryFieldValueItems": [{"WFItemType": 0, "WFKey": txt(k), "WFValue": v} for k, v in items]}, "WFSerializationType": "WFDictionaryFieldValue"}
act = lambda ident, u, **params: {"WFWorkflowActionIdentifier": f"is.workflow.actions.{ident}", "WFWorkflowActionParameters": {"UUID": u, **params}}

T, D, C1, LIST, CH, OPTS, PICK, C2, MSG = (U() for _ in range(9))
actions = [
    act("gettext", T, WFTextActionText=""),                                                  # 0: your token (asked on import)
    act("dictatetext", D, WFSpeechLanguage="en-IN", WFDictateTextStopListening="On Tap"),
    act("downloadurl", C1, WFURL=URL, WFHTTPMethod="POST", WFHTTPBodyType="JSON",
        WFJSONValues=body(("token", tok(T, "Text")), ("text", tok(D, "Dictated Text")))),
    act("getvalueforkey", LIST, WFInput=var(C1, "Contents of URL"), WFGetDictionaryValueType="Value", WFDictionaryKey="choices"),
    act("choosefromlist", CH, WFInput=var(LIST, "Dictionary Value"), WFChooseFromListActionPrompt="Save?"),
    act("getvalueforkey", OPTS, WFInput=var(C1, "Contents of URL"), WFGetDictionaryValueType="Value", WFDictionaryKey="options"),
    act("getvalueforkey", PICK, WFInput=var(OPTS, "Dictionary Value"), WFGetDictionaryValueType="Value", WFDictionaryKey=tok(CH, "Chosen Item")),
    act("downloadurl", C2, WFURL=URL, WFHTTPMethod="POST", WFHTTPBodyType="JSON",
        WFJSONValues=body(("token", tok(T, "Text")), ("plan", tok(PICK, "Dictionary Value")))),
    act("getvalueforkey", MSG, WFInput=var(C2, "Contents of URL"), WFGetDictionaryValueType="Value", WFDictionaryKey="message"),
    act("notification", U(), WFNotificationActionTitle="Paisa", WFNotificationActionBody=tok(MSG, "Dictionary Value"), WFNotificationActionSound=False),
]
shortcut = {
    "WFWorkflowActions": actions,
    "WFWorkflowClientVersion": "2605.0.5", "WFWorkflowMinimumClientVersion": 900, "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4292093695, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowImportQuestions": [{"ActionIndex": 0, "Category": "Parameter", "ParameterKey": "WFTextActionText", "DefaultValue": "",
                                   "Text": "Paste your Paisa voice token (app → Cards & settings → Voice entry)"}],
    "WFWorkflowInputContentItemClasses": [], "WFWorkflowOutputContentItemClasses": [], "WFWorkflowTypes": [], "WFWorkflowHasShortcutInputVariables": False,
    "WFQuickActionSurfaces": [],
}
out = sys.argv[1] if len(sys.argv) > 1 else "paisa-voice-unsigned.shortcut"
with open(out, "wb") as f: plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
print(out)
