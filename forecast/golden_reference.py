"""Print independent PyTorch references used by the portable-runtime regression tests."""
import json
import torch
from torch import nn


def main():
    checks = []
    for kind in ("GRU", "LSTM"):
        recurrent = getattr(nn, kind)(2, 2, batch_first=True)
        head = nn.Linear(2, 60)
        with torch.no_grad():
            for index, parameter in enumerate(list(recurrent.parameters()) + list(head.parameters())):
                parameter.copy_((torch.arange(parameter.numel()).reshape(parameter.shape) % 11)
                                * .03 - .15 + index * .01)
            for case in ("zero", "ramp", "signed"):
                if case == "zero":
                    inputs = torch.zeros(1, 30, 2)
                elif case == "ramp":
                    inputs = torch.arange(60).reshape(1, 30, 2).float() / 30 - 1
                else:
                    inputs = torch.tensor([-.2, .3]).repeat(1, 30, 1)
                output = head(recurrent(inputs)[0][:, -1]).reshape(30, 2) + inputs[0, -1]
                checks.append({"kind": kind, "case": case,
                               "expected": [output[i].tolist() for i in (0, 1, 29)]})
    print(json.dumps(checks, allow_nan=False))


if __name__ == "__main__":
    main()
