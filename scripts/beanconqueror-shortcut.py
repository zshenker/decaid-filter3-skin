"""Build the iPhone shortcut that sends Beanconqueror's backup to the skin.

Usage:
  python3 -I scripts/beanconqueror-shortcut.py TABLET_HOST:PORT OUT.shortcut

Writes an unsigned shortcut. Sign it on a Mac before sharing:
  shortcuts sign --mode anyone --input OUT.shortcut --output "Send Beanconqueror to Decaid.shortcut"

On import the iPhone asks for the home Wi-Fi name and the Beanconqueror export
folder (Files > On My iPhone > Beanconqueror > Download > Beanconqueror_export),
since neither can be known in advance. The automation that runs it when
Beanconqueror closes has to be added on the iPhone.
"""

import plistlib
import sys
import uuid

OBJ = "￼"
NAME = "Send Beanconqueror to Decaid"
FILE_PREFIX = "Beanconqueror_automatic_export"
OP_IS = 4
OP_BEGINS_WITH = 8


def new_id():
    return str(uuid.uuid4()).upper()


def action(identifier, **parameters):
    return {"WFWorkflowActionIdentifier": identifier, "WFWorkflowActionParameters": parameters}


def output(output_uuid, name, prop=None):
    value = {"Type": "ActionOutput", "OutputUUID": output_uuid, "OutputName": name}
    if prop:
        value["Aggrandizements"] = [{"Type": "WFPropertyVariableAggrandizement", "PropertyName": prop}]
    return value


def token_text(variable):
    return {
        "Value": {"string": OBJ, "attachmentsByRange": {"{0, 1}": variable}},
        "WFSerializationType": "WFTextTokenString",
    }


def plain_text(text):
    return {"Value": {"string": text}, "WFSerializationType": "WFTextTokenString"}


def json_field(key, variable):
    return {"WFItemType": 0, "WFKey": plain_text(key), "WFValue": token_text(variable)}


def build(host):
    wifi, folder, files, encoded, request = (new_id() for _ in range(5))
    group = new_id()
    actions = [
        action(
            "is.workflow.actions.getwifi",
            UUID=wifi,
            WFNetworkDetailsNetwork="Wi-Fi",
            WFWiFiDetail="Network Name",
        ),
        action(
            "is.workflow.actions.conditional",
            GroupingIdentifier=group,
            WFControlFlowMode=0,
            WFCondition=OP_IS,
            WFInput={
                "Type": "Variable",
                "Variable": {
                    "Value": output(wifi, "Network Details"),
                    "WFSerializationType": "WFTextTokenAttachment",
                },
            },
            WFConditionalActionString="",
        ),
        action("is.workflow.actions.file.getfoldercontents", UUID=folder, Recursive=False),
        action(
            "is.workflow.actions.filter.files",
            UUID=files,
            WFContentItemFilter={
                "Value": {
                    "WFActionParameterFilterPrefix": 1,
                    "WFContentPredicateBoundedDate": False,
                    "WFActionParameterFilterTemplates": [
                        {
                            "Operator": OP_BEGINS_WITH,
                            "Property": "Name",
                            "Removable": True,
                            "Values": {"String": FILE_PREFIX, "Unit": 4},
                        }
                    ],
                },
                "WFSerializationType": "WFContentPredicateTableTemplate",
            },
            WFContentItemSortProperty="Last Modified Date",
            WFContentItemSortOrder="Latest First",
            WFContentItemLimitEnabled=True,
            WFContentItemLimitNumber=1.0,
        ),
        action(
            "is.workflow.actions.base64encode",
            UUID=encoded,
            WFEncodeMode="Encode",
            WFBase64LineBreakMode="None",
        ),
        action(
            "is.workflow.actions.downloadurl",
            UUID=request,
            WFURL=f"http://{host}/api/v1/store/filter3-skin/bc-inbox",
            WFHTTPMethod="POST",
            WFHTTPBodyType="JSON",
            ShowHeaders=False,
            WFJSONValues={
                "Value": {
                    "WFDictionaryFieldValueItems": [
                        json_field("name", output(files, "Files", prop="Name")),
                        json_field("sentAt", {"Type": "CurrentDate"}),
                        json_field("zipBase64", output(encoded, "Base64 Encoded")),
                    ]
                },
                "WFSerializationType": "WFDictionaryFieldValue",
            },
        ),
        action(
            "is.workflow.actions.conditional",
            GroupingIdentifier=group,
            WFControlFlowMode=2,
        ),
    ]
    questions = [
        {
            "ActionIndex": 1,
            "Category": "Parameter",
            "ParameterKey": "WFConditionalActionString",
            "Text": "Your home Wi-Fi name, exactly as the iPhone shows it. The backup is only sent on this network.",
            "DefaultValue": "",
        },
        {
            "ActionIndex": 2,
            "Category": "Parameter",
            "ParameterKey": "WFFolder",
            "Text": "Choose Files > On My iPhone > Beanconqueror > Download > Beanconqueror_export.",
        },
    ]
    return {
        "WFWorkflowActions": actions,
        "WFWorkflowImportQuestions": questions,
        "WFWorkflowClientVersion": "2605.0.5",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": 2071128575, "WFWorkflowIconGlyphNumber": 61440},
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
        "WFQuickActionSurfaces": [],
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowName": NAME,
    }


def main(argv):
    if len(argv) != 3:
        print(__doc__)
        return 2
    with open(argv[2], "wb") as f:
        plistlib.dump(build(argv[1]), f, fmt=plistlib.FMT_BINARY)
    print(f"Wrote {argv[2]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
