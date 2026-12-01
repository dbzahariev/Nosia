import { Component } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
@Component({selector:'app-root',template:`<main class="min-h-screen flex flex-col items-center justify-center bg-stone-950 text-white text-center p-6"><p class="text-emerald-400 text-2xl font-bold tracking-widest">NOSIA 🇧🇬</p><h1 class="text-4xl md:text-7xl font-black my-8">ЯБА ДАБА ДУУУУУУУУ!</h1><p class="text-stone-400">v0.1.0 · Първи тест</p></main>`})
class App {}
bootstrapApplication(App).catch(console.error);