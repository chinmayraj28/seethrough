---
title: Harbour notes
author: Survey office
---

# Harbour notes

The survey ran for *three weeks*. Readings are in **centimetres** above datum, and `gauge_4` was replaced on day nine.[^1]

[^1]: The old gauge had drifted by two centimetres.

## Readings

| Station | Low | High |
|:--------|----:|-----:|
| North pier | 42 | 318 |
| Lock gate | 57 | 341 |
| Outer buoy | 12 | 296 |

## What to bring

1. Waders
2. A tape measure
   - fifty metres
   - not the short one
3. Dry socks

- [x] Tell the harbour office
- [ ] Return the key

> The tide does not wait, and neither does the ferry.

### Code

```python
def mean(levels):
    """Average, ignoring gaps."""
    ok = [x for x in levels if x is not None]
    return sum(ok) / len(ok)  # may divide by zero
```

![A plate](plate.png)

See [the tables](https://example.com/tables) or [jump to the readings](#readings). Emoji test, Ω ≈ ü 日本語.

<script>alert(1)</script>

![tracker](https://tracker.example/pixel.gif)
