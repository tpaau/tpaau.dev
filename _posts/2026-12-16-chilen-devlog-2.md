---
layout: subpage
title: glibc kinda sucks, actually
date: 2026-12-16 20:35:26 +0100
description: How I reduced memory usage in Chilen by over 40%.
image: /assets/images/blog/chilen-devlog-2/glibc-sucks.webp
og-image: /assets/images/blog/chilen-devlog-2/glibc-sucks.png
image-alt: "A Wojak wearing a 'thinking cap' saying 'this fucking sucks actually' and pointing at a drawing of the GNU head labelled 'The GNU C Library'."
css: [article, tooltip, code-with-copy, syntax, content-table, note]
js: [syntax-highlight, code-with-copy, microlighter/microlighter.min]
---

# {{ page.title }}

{% include widgets/content-table.html %}

{% include widgets/squiggle-wave.html height="10px" wavelength="40" %}

Lately, getting [Chilen](https://chilen.dev) ready for the first tagged release has been occupying my mind. I started working on the project last December, and have had a bunch of other projects on the side since, but Chilen remained the main focus.

<img
    width="1896"
    height="1136"
    src="/assets/images/blog/chilen-devlog-2/chilen-screen.webp"
    alt="Screenshot of Chilen in dark mode. An icon rail on the left links to Home, Favorites, Playlists, Tracks, Albums, Artists and Genres. The center shows the Alt Rock playlist of 195 tracks with a four-panel album art collage, Play and Shuffle buttons, and a track list underneath. The right sidebar shows the now-playing view for 'LOCKED INSIDE' by CYPARISS, Puhf and Scar$, with playback controls and a queue.">

I set myself a goal to release the initial version later this month, as a sort of Christmas gift. I'm just that jolly of a person. It's also a nice round date - a full year of development. See?

```bash
> git log --all --format=%cI | sort | head -n 1
2025-12-10T21:33:57+01:00
```

Over a year ago.

## Where it's at
I have an Obsidian note, or rather a dozen notes, outlining all the tasks I need to complete before shipping the initial release. I've been prioritizing bug fixes for v1.0.0, as I consider that release to be a testing ground for the backend. Then, once the backend has been tested properly on Linux, I'll work on supporting other platforms, and implement additional fancy features.

I’d much rather ship an app with a few things missing than leave people frustrated by disruptive bugs.

## The memory issues
While testing the new lazy cover caching system, I noticed a certain regression: After startup, Chilen would show up as using over 500 MiB of RAM in [`btop`](https://github.com/aristocratos/btop), and it would stay there. This only happened on the initial startup - once the covers were cached, subsequent starts stayed at a nice 260 MiB, like before. It wasn't a breaking bug, so I added it to the tasks for later, along with other performance optimizations.

You know what they say, *"Premature optimization is the root of all evil"*[^1]. Little did I know how trivial the bug was - or how simple the fix would be.

## Understanding the problem
To understand why this happens, we must first go over how Chilen allocates memory at startup, and how glibc handles those allocations.

### Chilen uses loads of RAM
But only during startup, not at runtime. When Chilen starts, it first indexes all the files in your music directory. It does so by starting indexing threads, one per CPU core.

Once the main window has opened, and the library has been loaded, the frontend asks the backend for cover images for certain library items. The backend used to cache those at startup, with the indexing threads, but now it caches them lazily: they're only ever extracted upon request. This cuts startup times significantly, even by 100x in some cases[^2].

The cover extractor module especially allocates quite a bit of memory. To cache an image, a thread has to first open the target file, grab image data from the found tags, decode the image, scale it down, encode it again, write it to disk, and then report back to the dispatcher. I'm simplifying here a bit, but that's the general idea. You can read the [source code](https://github.com/Chilen-dev/backend/blob/main/src/music_lib/covers/mod.rs) if you're curious about the details.

The cover extractor launches one thread per CPU core, and each holds several copies of the same image data in its working memory.

After the indexing and cover extraction, Chilen doesn't need much: just the music library, some lookup tables in the backend, fonts, and images displayed in the UI.

This means that the initial startup causes a burst of allocations for the indexing and cover caching threads, and those allocations are freed shortly after. If you have a basic understanding of how allocators work, you might know what's coming next.

### How glibc manages the heap
[Glibc](https://www.gnu.org/software/libc/) is the GNU C Library, the standard C library on most Linux systems. It provides the vital APIs programs need to function: file access, network sockets, and, most importantly for us, memory.

Under the hood, glibc uses the `ptmalloc` (pthreads malloc) allocator. `ptmalloc` splits heap memory into areas: one main area and several non-main areas. The main area is given to the first thread of the program, and subsequent threads allocate their own areas.

This is because when a thread allocates or frees memory, it first has to lock its area. If all threads shared the same one, they would have to wait for the same lock. Everything slows down.

{% capture note_content %}
On my system, the actual allocator used is [`hardened_malloc`](https://github.com/GrapheneOS/hardened_malloc). For all intents and purposes, we can simply assume that my ThinkPad runs `ptmalloc`, like most machines.[^3]
{% endcapture %}
{% include widgets/note.html content=note_content %}


Now let's consider how the two things come together.

## glibc kinda sucks, actually
<img
    width="749"
    height="387"
    src="/assets/images/blog/chilen-devlog-2/glibc-sucks.webp"
    alt="{{ page.image-alt }}">

Turns out, `ptmalloc` is kinda dumb. Just like a human brain, it's designed for certain common scenarios, and takes a best-effort approach that fits *most* use cases. But **most** doesn't mean **all**, and Chilen just so happens to be a fairly niche use case for it.

### The Swiss cheese of a heap
The entire heap usage after a cold startup[^4] can be summarized as follows:
1. The backend starts and does a bunch of heap allocations for indexing
2. The main window launches and allocates heap memory for fonts and other data
3. The cover extractor allocates memory for the cover images
4. The app window loads and allocates new images

Allocations in points 1 and 3 are transient - it's scratchpad memory freed right after they're allocated. Used for a few seconds at most.

The thing is: `ptmalloc` never hands freed chunks back to the OS, unless they sit at the very top of the heap (excluding `mmap`-ed chunks[^5]). Even though they aren't used anymore. Why???

Just to visualize things, the memory layout after a cold startup looked roughly like this:

<img
    width="1514"
    height="1168"
    src="/assets/images/blog/chilen-devlog-2/chilen-heap-layout.webp"
    alt="Diagram I've drawn in Krita titled 'Chilen heap memory layout (after cold startup)'. A bar runs from Start to End along the address space, showing small green backend allocations at the start, a pink frontend allocation block, large grey free-space gaps, and another pink block at the end. The legend maps green to backend allocations, pink to frontend allocations, and grey to free space.">

At the front we have the initial allocations made by the backend on startup, then initial frontend allocations (mainly fonts), then the freed scratchpad pages, and finally additional heap allocations made by the frontend.

There are lots of gaps that aren't returned to the OS, despite being marked as free. In fact, most of the memory taken by Chilen is empty at this point. It has more holes in it than Swiss cheese.

`ptmalloc` doesn't return those empty spaces because they aren't at the end of the heap. If those gaps sat at the end, it would trim them. Otherwise, it won't.

And there's a reason for it: moving memory around is expensive. If we allocated 10 GiB, freed all of it but the last item in the address space, all memory would be held in the app's RSS[^6]. The memory is only ever trimmed from the end.

Here's a small PoC:
```rust
use std::{fs, thread, time::Duration};

fn report(label: &str) {
    let status = fs::read_to_string("/proc/self/status").unwrap();
    let rss = status
        .lines()
        .find(|line| line.starts_with("VmRSS:"))
        .and_then(|line| line.split_whitespace().nth(1))
        .unwrap();
    println!("{label}: {rss} KiB RSS");
}

fn main() {
    const BLOCK: usize = 64 * 1024; // The size of one allocation, 65536 B
    const COUNT: usize = 4096; // The number of allocations

    report("Before");

    // Total of 256 MiB
    let mut blocks: Vec<Vec<u8>> = (0..COUNT).map(|_| vec![1_u8; BLOCK]).collect();

    report("After allocation");

    #[allow(unused)]
    let keeper = blocks.pop().unwrap(); // Keep one allocation alive.
    drop(blocks); // Free the rest.
    thread::sleep(Duration::from_millis(200));

    report("After freeing other allocations");
}
```

And the output reads:
```
Before: 2352 KiB RSS
After allocation: 264656 KiB RSS
After freeing other allocations: 264724 KiB RSS
```

Glibc takes this approach because that's what most programs need. They allocate heap memory, and then use roughly the same amount for their entire lifetime. Chilen is the exact opposite: there's a burst of allocations on start, and then nothing.

### Non-main areas
Very similar issue to the first one. Remember the non-main heap areas for threads I mentioned? Those are never released back to the OS. Yeah.

They are kept in memory, because the expectation is that they will be needed for the upcoming threads - but those never come. And the backend spawns one thread per CPU core by default. Yikes.

## The fix
The main fix is telling glibc how to adjust its behavior to fit the use case of Chilen. I also employed extra mitigations that reduce the peak memory bursts and allocation count.

### Taming glibc
The first fix treats the Swiss cheese syndrome:
```rust
#[cfg(all(target_os = "linux", target_env = "gnu"))]
if queued_tasks.is_empty() {
  unsafe { libc::malloc_trim(0) };
}
```

This code is at [`covers/mod.rs` in the backend](https://github.com/Chilen-dev/backend/blob/main/src/music_lib/covers/mod.rs), taken from the dispatcher loop. It's run once every queued task has been handed to a worker, and it makes sure `ptmalloc` hands free memory back to the OS then and there[^7] - both the free space at the top of the heap and the holes in the middle. The heap layout stays the same, but the pages behind those holes are gone from the RSS. No more Swiss cheese!

---

The next patch tackles the non-main area issue:
```rust
#[cfg(all(target_os = "linux", target_env = "gnu"))]
unsafe {
  libc::mallopt(libc::M_ARENA_MAX, 1)
};
```

This is taken from the [`Backend::run` constructor in the backend](https://github.com/Chilen-dev/backend/blob/main/src/lib.rs). This simple fix forces `ptmalloc` to only allocate one heap area, which all threads then share. This does reduce indexing and cover caching performance a bit, as all threads now have to lock the same area for allocations, but it's not really noticeable to the end user.

### Other mitigations
I also decided on some additional patches that reduce peak memory usage. Consider them supplementary to the allocator taming.

#### Limit maximum extraction thread count to 4
The cover extraction process is an I/O-bound operation anyway, so there's usually no need to spawn more than 4 threads. Unless you use a crazy fast ramdisk, maybe.

It's still blazingly fast.

<video width="1896" height="1136" controls>
  <source src="/assets/videos/blog/chilen-devlog-2/2026-12-16 16-27-40.mp4" type="video/mp4">
Your browser does not support the video tag.
</video>

Fewer threads = smaller peak heap usage. Simple as that.

#### Smarter memory management
Extraction threads now drop image buffers the second they're no longer necessary. Normally, those would only be dropped once the thread exits. That way the freed memory can be reused for new buffers. Lower peak usage and fewer allocations!

## Results
After the patches, the startup memory spikes were no more! What's more, the idle RAM usage went down from around 260 MiB to roughly 150 MiB on my machine. That's an over 40% improvement!

**Success!** ✨

<img
    class="compact"
    width="388"
    height="498"
    src="/assets/images/blog/chilen-devlog-2/frieren-grin.gif"
    alt="Animated GIF of Frieren with her eyes closed and a slight smile, looking very content. A yellow sparkle flickers beside her head.">

## Conclusion
Is it just me or are those allocators kind of fun? Like, it's nice to learn a bit more about the internals of the OS I use every day, you know?

Anyway, that's all from me now. Maybe I'll do another post soon™.

Also, what do you think of the redesign of my site? Is it good? Better than the previous version? Let me know!

---

[^1]: Donald Knuth, *Structured Programming with go to Statements* (1974)
[^2]: Even if the covers were all already cached, the backend had to check for existence of two additional files per track, and two per playlist. Otherwise, it had to cache *all unique cover images*, which would take up to a minute for very large libraries.
[^3]: The patches below are glibc-specific (`target_env = "gnu"`); `hardened_malloc` exposes the same API but trims differently, so these results describe the `ptmalloc` path.
[^4]: Cold startup is when no cover images are cached. As opposed to warm startup, where cover images are all cached.
[^5]: `mmap` maps memory directly from the kernel. Allocations above the mmap threshold bypass the heap, so they're returned to the OS as soon as they're freed.
[^6]: Resident Set Size, the total amount of physical memory given to the process by the OS.
[^7]: The argument to `malloc_trim` is how much padding to leave at the top of the heap; `0` asks glibc to release as much free space as it can. Under the hood, it shrinks the top of the heap and `madvise`s the free chunks sitting in the middle - those are the ones responsible for our Swiss cheese.
