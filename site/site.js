/* Basic motion with GSAP. Durations stay in the 150–500ms interaction range,
   entrance motion eases out, and looping accents stop after a few cycles. */
(function () {
	const gsap = window.gsap;
	if (!gsap) {
		return;
	}

	if (window.ScrollTrigger) {
		gsap.registerPlugin(window.ScrollTrigger);
	}

	const mm = gsap.matchMedia();

	mm.add("(prefers-reduced-motion: no-preference)", () => {
		const heroPaths = gsap.utils.toArray(".hero-visual .trace-draw");
		const heroNodes = gsap.utils.toArray(".hero-visual .trace-node, .hero-visual .trace-node-signal");
		const heroCopy = gsap.utils.toArray(".hero-copy .lede, .hero-copy .actions, .hero-copy .hero-meta");

		if (heroPaths.length) {
			gsap.set(heroPaths, { strokeDasharray: 1, strokeDashoffset: 1 });
			gsap.set(heroNodes, { opacity: 0 });
			const hero = gsap.timeline({ defaults: { ease: "power2.out" } });
			hero
				.to(heroPaths, { strokeDashoffset: 0, duration: 0.5, stagger: 0.08 }, 0)
				.to(heroNodes, { opacity: 1, duration: 0.22, stagger: 0.06 }, 0.08)
				.from(heroCopy, { opacity: 0, y: 10, duration: 0.4, stagger: 0.05 }, 0.16);
		}

		const halos = gsap.utils.toArray(".hero-visual .trace-halo");
		if (halos.length) {
			// Three finite pulses, under 5 seconds, then settle.
			gsap.fromTo(
				halos,
				{ scale: 0.55, opacity: 0.7, transformOrigin: "center" },
				{ scale: 2.6, opacity: 0, duration: 1.2, ease: "power1.out", repeat: 2, repeatDelay: 0.15 },
			);
		}

		const statusDots = gsap.utils.toArray(".status.good .status-dot");
		if (statusDots.length) {
			gsap.to(statusDots, { opacity: 0.35, duration: 0.8, ease: "sine.inOut", yoyo: true, repeat: 3 });
		}

		const diagrams = gsap.utils.toArray(".lifecycle-svg, .relay-svg");
		diagrams.forEach((svg) => {
			const paths = gsap.utils.toArray(svg.querySelectorAll(".trace-draw"));
			if (!paths.length) {
				return;
			}
			gsap.set(paths, { strokeDasharray: 1, strokeDashoffset: 1 });
			const timeline = gsap.timeline({ paused: true, defaults: { ease: "power2.out" } });
			timeline.to(paths, { strokeDashoffset: 0, duration: 0.5, stagger: 0.07 });

			if (window.ScrollTrigger) {
				window.ScrollTrigger.create({
					trigger: svg,
					start: "top 82%",
					once: true,
					onEnter: () => timeline.play(),
				});
			} else {
				timeline.play();
			}
		});
	});
})();
