import os
import json
import torch
from torch.utils.data import Dataset


def load_samples(data_dir, labels_file):
    with open(labels_file, "r", encoding="utf-8") as f:
        labels = json.load(f)
    label_map = {lbl: i for i, lbl in enumerate(labels)}

    samples = []
    if os.path.exists(data_dir):
        for file in sorted(os.listdir(data_dir)):
            if not file.endswith(".json"):
                continue
            path = os.path.join(data_dir, file)
            with open(path, "r", encoding="utf-8") as f:
                item = json.load(f)
            lbl = item.get("label")
            frames = item.get("data")
            if lbl in label_map and isinstance(frames, list) and len(frames) == 30:
                signer = str(item.get("signer") or "default").strip()
                samples.append((frames, label_map[lbl], signer))
    return labels, samples


class SignDataset(Dataset):
    def __init__(self, samples, transform=False):
        self.samples = samples
        self.transform = transform

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        x, y, _ = self.samples[idx]
        x_tensor = torch.tensor(x, dtype=torch.float32)

        if self.transform:
            scale = 1.0 + (torch.rand(1).item() - 0.5) * 0.1
            shift = (torch.rand(1).item() - 0.5) * 0.05
            noise = torch.randn_like(x_tensor) * 0.005
            x_tensor = x_tensor * scale + shift + noise

        return x_tensor, torch.tensor(y, dtype=torch.long)
