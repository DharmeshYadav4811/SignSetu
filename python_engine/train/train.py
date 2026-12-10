import os
import random
import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import DataLoader
from sklearn.metrics import confusion_matrix
from model import SignNet
from dataset import load_samples, SignDataset


def split_samples(samples):
    signers = sorted({s[2] for s in samples})
    if len(signers) >= 2:
        # Hold out one signer (the smallest non-empty group closest to 20%) for signer-independent val
        counts = {sg: sum(1 for s in samples if s[2] == sg) for sg in signers}
        target = 0.2 * len(samples)
        val_signer = min(signers, key=lambda sg: abs(counts[sg] - target))
        train_s = [s for s in samples if s[2] != val_signer]
        val_s = [s for s in samples if s[2] == val_signer]
        print(f"Person-independent split: val signer='{val_signer}' ({len(val_s)} samples)")
        return train_s, val_s

    print("WARNING: Only 1 signer found; using random 80/20 split. Collect from 2+ signers for final eval.")
    shuffled = list(samples)
    random.Random(42).shuffle(shuffled)
    cut = max(1, int(0.8 * len(shuffled)))
    return shuffled[:cut], shuffled[cut:]


def train_model():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    data_dir = os.path.join(os.path.dirname(base_dir), "data")
    labels_file = os.path.join(base_dir, "labels.json")

    labels, samples = load_samples(data_dir, labels_file)
    if not samples:
        print(f"No valid 30-frame samples found in {data_dir}. Record data at /collect first.")
        return

    train_samples, val_samples = split_samples(samples)
    train_ds = SignDataset(train_samples, transform=True)
    val_ds = SignDataset(val_samples, transform=False)

    train_loader = DataLoader(train_ds, batch_size=32, shuffle=True)
    val_loader = DataLoader(val_ds, batch_size=32)

    model = SignNet(len(labels))
    criterion = nn.CrossEntropyLoss()
    optimizer = optim.Adam(model.parameters(), lr=0.001)

    print(f"Training on {len(train_ds)} samples, validating on {len(val_ds)} samples.")
    best_acc = -1.0
    best_preds, best_targets = [], []
    model_path = os.path.join(base_dir, "sign_model.pth")

    for epoch in range(50):
        model.train()
        total_loss = 0.0
        for x, y in train_loader:
            optimizer.zero_grad()
            loss = criterion(model(x), y)
            loss.backward()
            optimizer.step()
            total_loss += loss.item()

        model.eval()
        correct = 0
        all_preds, all_targets = [], []
        with torch.no_grad():
            for x, y in val_loader:
                preds = model(x).argmax(dim=1)
                correct += (preds == y).sum().item()
                all_preds.extend(preds.tolist())
                all_targets.extend(y.tolist())

        val_acc = correct / max(len(val_ds), 1)
        if val_acc >= best_acc:
            best_acc = val_acc
            best_preds, best_targets = all_preds, all_targets
            torch.save(model.state_dict(), model_path)

        print(f"Epoch {epoch+1:02d} | Loss: {total_loss/len(train_loader):.4f} | Val Acc: {val_acc:.4f}")

    print(f"Training complete. Best Val Acc: {best_acc:.4f} (saved to {model_path})")
    print("\nConfusion Matrix:")
    print(confusion_matrix(best_targets, best_preds))


if __name__ == "__main__":
    train_model()
