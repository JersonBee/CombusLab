"""Create synthetic PyTorch parity vectors in Colab. Never trains on NASA data."""
import argparse
import hashlib
import json
from pathlib import Path
import platform

import torch
from torch import nn


def export_model(recurrent, head, history, hz):
    def flat(tensor):
        return tensor.detach().cpu().reshape(-1).tolist()
    return {"schema": "combuslab-recurrent-v1", "kind": type(recurrent).__name__,
        "hidden": recurrent.hidden_size, "history_s": history, "hz": hz,
        "output_steps": 30 * hz, "residual_last": True,
        "weights": {"input": flat(recurrent.weight_ih_l0),
            "recurrent": flat(recurrent.weight_hh_l0),
            "input_bias": flat(recurrent.bias_ih_l0),
            "recurrent_bias": flat(recurrent.bias_hh_l0),
            "head": flat(head.weight), "head_bias": flat(head.bias)}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("/content/recurrent-probe.json"))
    args = parser.parse_args()
    torch.set_num_threads(1)
    torch.manual_seed(7301)
    models = []
    for kind in (nn.GRU, nn.LSTM):
        for hist, hz, size in ((30, 1, 2), (30, 1, 32), (60, 1, 32), (30, 5, 32), (60, 5, 32)):
            rnn = kind(2, size, batch_first=True).eval()
            head = nn.Linear(size, 60 * hz).eval()
            n = hist * hz
            inputs = torch.stack([torch.zeros(n, 2),
                torch.linspace(-2, 2, n * 2).reshape(n, 2),
                torch.tensor([-.01, 0.]).repeat(n, 1), torch.randn(n, 2)])
            with torch.inference_mode():
                sequence, _ = rnn(inputs)
                result = head(sequence[:, -1]).reshape(4, 30 * hz, 2) + inputs[:, -1:, :]
            artifact = export_model(rnn, head, hist, hz)
            cases = [{"name": name, "input": x.tolist(), "expected": y.tolist()}
                     for name, x, y in zip(("zero", "ramp", "signed", "random"), inputs, result)]
            models.append({"id": f"{kind.__name__}-{hist}s-{hz}Hz-{size}",
                           "artifact": artifact, "cases": cases})
    payload = {"scope": "synthetic_runtime_probe_not_a_scientific_forecast", "trained": False,
        "torch_version": torch.__version__, "python": platform.python_version(),
        "exporter_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "absolute_tolerance": 1e-5, "relative_tolerance": 1e-5, "models": models}
    args.output.write_text(json.dumps(payload, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    print(json.dumps({"path": str(args.output), "sha256": hashlib.sha256(args.output.read_bytes()).hexdigest(),
        "models": len(models), "cases": sum(len(m["cases"]) for m in models),
        "bytes": args.output.stat().st_size, "torch": torch.__version__}, indent=2))


if __name__ == "__main__":
    main()
